import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import Stripe from 'stripe';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_IMAGE_CHARS = 12_000_000;
const MAX_DOC_BASE64_CHARS = 24_000_000;
const MAX_TEXT_CHARS = 100_000;

const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

interface TranscribeRequestBody {
  imageDataUrl?: unknown;
  languageHint?: unknown;
  mode?: unknown;
}

interface CorrectRequestBody {
  text?: unknown;
  context?: unknown;
}

interface AnalyzeDocRequestBody {
  fileBase64?: unknown;
  mimeType?: unknown;
  fileName?: unknown;
  question?: unknown;
}

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  return { mimeType, data: match[2] };
}

function safeSendWs(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

const RUNTIME_HMAC_KEY =
  process.env.STRIPE_WEBHOOK_SECRET ||
  process.env.STRIPE_SECRET_KEY ||
  crypto.randomBytes(32).toString('hex');

function getFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return parsed.projectId || '';
  } catch {
    return '';
  }
}

const FIREBASE_PROJECT_ID = getFirebaseProjectId();
const adminApp =
  FIREBASE_PROJECT_ID && !FIREBASE_PROJECT_ID.includes('remixed')
    ? getApps().length
      ? getApp()
      : initializeApp({ projectId: FIREBASE_PROJECT_ID })
    : null;

function getStripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  return new Stripe(key);
}

interface VerifiedStripeGrant {
  uid: string;
  plan: 'pro_monthly' | 'pro_lifetime';
  amountPaid: number;
  currency: string;
  transactionId: string;
  createdAt: string;
}

const stripeGrantsByUid = new Map<string, VerifiedStripeGrant>();
const stripeTransactions: VerifiedStripeGrant[] = [];

function signReceiptToken(grant: VerifiedStripeGrant): string {
  const payload = Buffer.from(JSON.stringify(grant), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', RUNTIME_HMAC_KEY)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyReceiptToken(token: string): VerifiedStripeGrant | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', RUNTIME_HMAC_KEY)
    .update(payload)
    .digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as VerifiedStripeGrant;
  } catch {
    return null;
  }
}

async function verifyBearerUser(req: Request): Promise<DecodedIdToken | null> {
  if (!adminApp) return null;
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    const isVerified =
      decoded.email_verified === true ||
      Boolean(decoded.phone_number && decoded.firebase?.sign_in_provider === 'phone');
    return isVerified ? decoded : null;
  } catch {
    return null;
  }
}

const BOOTSTRAPPED_OWNER_EMAIL = 'meyoyoyashi7@gmail.com';

function checkEnvOwnerStatus(decoded: DecodedIdToken): {
  envLockActive: boolean;
  isEnvOwner: boolean;
} {
  const envUid = process.env.OWNER_UID?.trim() || '';
  const envEmail = (process.env.OWNER_EMAIL?.trim() || BOOTSTRAPPED_OWNER_EMAIL).toLowerCase();
  const envLockActive = Boolean(envUid || envEmail);
  if (!envLockActive) {
    return { envLockActive: false, isEnvOwner: false };
  }
  const matchesUid = Boolean(envUid && decoded.uid === envUid);
  const matchesEmail = Boolean(
    envEmail &&
      decoded.email_verified === true &&
      typeof decoded.email === 'string' &&
      decoded.email.toLowerCase() === envEmail
  );
  return {
    envLockActive: true,
    isEnvOwner: matchesUid || matchesEmail,
  };
}

function resolveSafeBaseUrl(req: Request): string {
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && /^https?:\/\//i.test(appUrl) && !appUrl.includes('MY_APP_URL')) {
    return appUrl.replace(/\/+$/, '');
  }
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  const proto = req.get('x-forwarded-proto') || (host.includes('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

async function startServer() {
  const app = express();

  // Stripe webhook requires raw body before express.json()
  app.post(
    '/api/billing/webhook',
    express.raw({ type: 'application/json' }),
    (req: Request, res: Response) => {
      const stripe = getStripeClient();
      const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
      if (!stripe || !webhookSecret) {
        res.status(400).json({ error: 'Stripe webhook is not configured.' });
        return;
      }
      const sig = req.headers['stripe-signature'];
      if (typeof sig !== 'string') {
        res.status(400).json({ error: 'Missing Stripe signature.' });
        return;
      }
      try {
        const event = stripe.webhooks.constructEvent(req.body as Buffer, sig, webhookSecret);
        if (event.type === 'checkout.session.completed') {
          const session = event.data.object as Stripe.Checkout.Session;
          const uid = session.metadata?.uid;
          const plan = session.metadata?.plan === 'pro_monthly' ? 'pro_monthly' : 'pro_lifetime';
          if (uid && session.payment_status === 'paid') {
            const grant: VerifiedStripeGrant = {
              uid,
              plan,
              amountPaid: Number(((session.amount_total ?? 0) / 100).toFixed(2)),
              currency: (session.currency || 'usd').toUpperCase(),
              transactionId: session.id,
              createdAt: new Date().toISOString(),
            };
            stripeGrantsByUid.set(uid, grant);
            if (!stripeTransactions.some((t) => t.transactionId === grant.transactionId)) {
              stripeTransactions.unshift(grant);
            }
          }
        }
        res.json({ received: true });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Webhook signature verification failed.',
        });
      }
    }
  );

  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/billing/status', (_req, res) => {
    res.json({
      stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
      webhookConfigured: Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim()),
      ownerEnvLocked: Boolean(
        process.env.OWNER_EMAIL?.trim() ||
          process.env.OWNER_UID?.trim() ||
          BOOTSTRAPPED_OWNER_EMAIL
      ),
    });
  });

  app.post('/api/billing/verify-owner', async (req, res) => {
    const decoded = await verifyBearerUser(req);
    if (!decoded) {
      res.status(401).json({ error: 'Valid signed-in account required.' });
      return;
    }
    const status = checkEnvOwnerStatus(decoded);
    res.json(status);
  });

  app.post('/api/billing/create-checkout-session', async (req, res) => {
    const decoded = await verifyBearerUser(req);
    if (!decoded) {
      res.status(401).json({ error: 'Please sign in before checking out.' });
      return;
    }

    const stripe = getStripeClient();
    if (!stripe) {
      res.status(503).json({
        stripeConfigured: false,
        error: 'Live card checkout requires STRIPE_SECRET_KEY in server Secrets.',
      });
      return;
    }

    try {
      const body = req.body as {
        plan?: unknown;
        priceAmount?: unknown;
        currency?: unknown;
      };
      const plan = body?.plan === 'pro_monthly' ? 'pro_monthly' : 'pro_lifetime';
      const priceNum = Number(body?.priceAmount);
      if (!Number.isFinite(priceNum) || priceNum < 1 || priceNum > 50000) {
        res.status(400).json({ error: 'Invalid checkout amount.' });
        return;
      }
      const currencyRaw =
        typeof body?.currency === 'string' ? body.currency.toLowerCase() : 'usd';
      const allowedCurrencies = new Set(['usd', 'eur', 'gbp', 'inr', 'jpy', 'cad', 'aud']);
      const currency = allowedCurrencies.has(currencyRaw) ? currencyRaw : 'usd';
      const unitAmount =
        currency === 'jpy' ? Math.round(priceNum) : Math.round(priceNum * 100);

      const baseUrl = resolveSafeBaseUrl(req);
      const session = await stripe.checkout.sessions.create({
        mode: plan === 'pro_monthly' ? 'subscription' : 'payment',
        customer_email: decoded.email || undefined,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency,
              unit_amount: unitAmount,
              ...(plan === 'pro_monthly' ? { recurring: { interval: 'month' } } : {}),
              product_data: {
                name:
                  plan === 'pro_monthly'
                    ? 'Scripta Atelier Pro Monthly'
                    : 'Scripta Atelier Pro Lifetime Unlock',
                description:
                  'Unlimited handwriting scans, document analysis, live translation, voice studio & offline packs.',
              },
            },
          },
        ],
        metadata: {
          uid: decoded.uid,
          plan,
        },
        success_url: `${baseUrl}/?checkout_session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${baseUrl}/?checkout_cancelled=1`,
      });

      res.json({ url: session.url, sessionId: session.id });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to start Stripe checkout.';
      console.error('Stripe checkout error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/billing/verify-session', async (req, res) => {
    const decoded = await verifyBearerUser(req);
    if (!decoded) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const stripe = getStripeClient();
    if (!stripe) {
      res.status(503).json({ error: 'Stripe is not configured on the server.' });
      return;
    }
    try {
      const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
      if (!sessionId || !/^cs_[a-zA-Z0-9_]+$/.test(sessionId)) {
        res.status(400).json({ error: 'Invalid checkout session identifier.' });
        return;
      }
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.payment_status !== 'paid') {
        res.status(402).json({ error: 'Payment has not completed yet.' });
        return;
      }
      if (session.metadata?.uid !== decoded.uid) {
        res.status(403).json({ error: 'Checkout session belongs to a different account.' });
        return;
      }

      const plan = session.metadata?.plan === 'pro_monthly' ? 'pro_monthly' : 'pro_lifetime';
      const grant: VerifiedStripeGrant = {
        uid: decoded.uid,
        plan,
        amountPaid: Number(((session.amount_total ?? 0) / 100).toFixed(2)),
        currency: (session.currency || 'usd').toUpperCase(),
        transactionId: session.id,
        createdAt: new Date().toISOString(),
      };
      stripeGrantsByUid.set(decoded.uid, grant);
      if (!stripeTransactions.some((t) => t.transactionId === grant.transactionId)) {
        stripeTransactions.unshift(grant);
      }

      res.json({
        verified: true,
        grant,
        receiptToken: signReceiptToken(grant),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to verify Stripe session.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/billing/my-stripe-entitlement', async (req, res) => {
    const decoded = await verifyBearerUser(req);
    if (!decoded) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const memGrant = stripeGrantsByUid.get(decoded.uid);
    if (memGrant) {
      res.json({ active: true, grant: memGrant });
      return;
    }
    const headerReceipt = req.headers['x-stripe-receipt'];
    if (typeof headerReceipt === 'string') {
      const parsed = verifyReceiptToken(headerReceipt);
      if (parsed && parsed.uid === decoded.uid) {
        stripeGrantsByUid.set(decoded.uid, parsed);
        res.json({ active: true, grant: parsed });
        return;
      }
    }
    res.json({ active: false, grant: null });
  });

  app.get('/api/billing/owner-stripe-ledger', async (req, res) => {
    const decoded = await verifyBearerUser(req);
    if (!decoded) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const ownerCheck = checkEnvOwnerStatus(decoded);
    if (ownerCheck.envLockActive && !ownerCheck.isEnvOwner) {
      res.status(403).json({ error: 'Owner authorization required.' });
      return;
    }

    const stripe = getStripeClient();
    if (!stripe) {
      res.json({ stripeConfigured: false, transactions: stripeTransactions.slice(0, 25) });
      return;
    }

    try {
      const sessions = await stripe.checkout.sessions.list({ limit: 20 });
      const liveTx = sessions.data
        .filter((s) => s.payment_status === 'paid')
        .map((s) => ({
          uid: s.metadata?.uid || 'customer',
          plan: s.metadata?.plan === 'pro_monthly' ? 'pro_monthly' : 'pro_lifetime',
          amountPaid: Number(((s.amount_total ?? 0) / 100).toFixed(2)),
          currency: (s.currency || 'usd').toUpperCase(),
          transactionId: s.id,
          createdAt: new Date(s.created * 1000).toISOString(),
        }));
      res.json({ stripeConfigured: true, transactions: liveTx });
    } catch {
      res.json({ stripeConfigured: true, transactions: stripeTransactions.slice(0, 25) });
    }
  });

  app.post('/api/transcribe', async (req, res) => {
    try {
      const body = req.body as TranscribeRequestBody;
      if (typeof body?.imageDataUrl !== 'string' || body.imageDataUrl.length > MAX_IMAGE_CHARS) {
        res.status(400).json({ error: 'Invalid or oversized image payload.' });
        return;
      }

      const parsed = parseDataUrl(body.imageDataUrl);
      if (!parsed) {
        res.status(400).json({ error: 'Image must be a valid PNG, JPEG, or WebP data URL.' });
        return;
      }

      const languageHint =
        typeof body.languageHint === 'string' && body.languageHint.trim()
          ? body.languageHint.trim().slice(0, 60)
          : 'Auto-detect';
      const mode =
        typeof body.mode === 'string' && ['academic', 'meeting', 'journal', 'math'].includes(body.mode)
          ? body.mode
          : 'academic';

      const ai = getGenAIClient();

      const prompt = [
        'Transcribe every word, symbol, equation, checkbox, heading, and handwritten tag from this handwritten image with maximum fidelity.',
        `Context mode: ${mode}. Language hint: ${languageHint}.`,
        'Perform two passes internally:',
        '1) rawTranscript: exact verbatim transcription preserving structure, headings, lists, and any original handwritten misspellings or crossed-out clues.',
        "2) correctedTranscript: apply smart mistake-correction (fixing ambiguous cursive characters, spelling slips, punctuation, broken word wraps, and formatting into clean Markdown) without altering the author's meaning.",
        '3) corrections: list every specific spelling/OCR mistake fixed between rawTranscript and correctedTranscript (up to 25 items).',
        '4) tags: extract 2 to 8 concise lowercase searchable tags (including any explicit handwritten tags like #design or circled labels, normalized without #).',
        '5) title: create a crisp, descriptive 3-to-8-word title.',
        '6) summary: write a concise 1-to-2 sentence overview.',
        '7) confidenceScore: integer 0-100 estimating overall legibility and OCR certainty.',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: parsed.mimeType,
                data: parsed.data,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          systemInstruction:
            'You are a precision optical handwriting recognition and editorial proofreading engine. Preserve technical terms, formulas, and numbered lists accurately.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              rawTranscript: { type: Type.STRING },
              correctedTranscript: { type: Type.STRING },
              summary: { type: Type.STRING },
              confidenceScore: { type: Type.NUMBER },
              detectedLanguage: { type: Type.STRING },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              corrections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    original: { type: Type.STRING },
                    corrected: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['original', 'corrected', 'reason'],
                },
              },
            },
            required: [
              'title',
              'rawTranscript',
              'correctedTranscript',
              'summary',
              'confidenceScore',
              'tags',
              'corrections',
            ],
          },
        },
      });

      const jsonText = (response.text ?? '').trim();
      if (!jsonText) {
        res.status(502).json({ error: 'Transcription model returned an empty response.' });
        return;
      }

      res.json(JSON.parse(jsonText));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to transcribe handwritten image.';
      console.error('Transcribe error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/correct', async (req, res) => {
    try {
      const body = req.body as CorrectRequestBody;
      if (typeof body?.text !== 'string' || !body.text.trim() || body.text.length > MAX_TEXT_CHARS) {
        res.status(400).json({ error: 'Text must be a non-empty string under 100,000 characters.' });
        return;
      }

      const context = typeof body.context === 'string' ? body.context.slice(0, 120) : 'general notes';
      const ai = getGenAIClient();

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Proofread and apply OCR mistake correction to this transcribed handwritten note (context: ${context}). Fix misread letters, spelling typos, spacing, and Markdown list/heading formatting while preserving the author's exact voice and facts.\n\nText:\n${body.text}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              correctedTranscript: { type: Type.STRING },
              summary: { type: Type.STRING },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              corrections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    original: { type: Type.STRING },
                    corrected: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['original', 'corrected', 'reason'],
                },
              },
            },
            required: ['correctedTranscript', 'summary', 'tags', 'corrections'],
          },
        },
      });

      const jsonText = (response.text ?? '').trim();
      if (!jsonText) {
        res.status(502).json({ error: 'Correction model returned an empty response.' });
        return;
      }

      res.json(JSON.parse(jsonText));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to correct note text.';
      console.error('Correct error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/analyze-doc', async (req, res) => {
    const ai = getGenAIClient();
    let uploadedFileName: string | null = null;
    try {
      const body = req.body as AnalyzeDocRequestBody;
      if (typeof body?.fileBase64 !== 'string' || !body.fileBase64 || body.fileBase64.length > MAX_DOC_BASE64_CHARS) {
        res.status(400).json({ error: 'File payload is missing or exceeds the size limit.' });
        return;
      }
      if (typeof body?.mimeType !== 'string' || !ALLOWED_DOC_MIMES.has(body.mimeType)) {
        res.status(400).json({ error: 'Unsupported document type. Upload PDF, DOCX, XLSX, or PPTX.' });
        return;
      }

      const fileName =
        typeof body.fileName === 'string' && body.fileName.trim()
          ? body.fileName.trim().slice(0, 140)
          : 'uploaded-document';
      const question =
        typeof body.question === 'string' && body.question.trim()
          ? body.question.trim().slice(0, 2000)
          : '';

      const base64Clean = body.fileBase64.replace(/^data:[^;]+;base64,/, '');
      const rawBuffer = Buffer.from(base64Clean, 'base64');

      let filePart:
        | { inlineData: { mimeType: string; data: string } }
        | { fileData: { fileUri: string; mimeType: string } };

      if (rawBuffer.byteLength > 8 * 1024 * 1024) {
        const blob = new Blob([rawBuffer], { type: body.mimeType });
        const uploaded = await ai.files.upload({
          file: blob,
          config: { mimeType: body.mimeType, displayName: fileName },
        });
        uploadedFileName = uploaded.name ?? null;
        if (!uploaded.uri) {
          throw new Error('File upload succeeded without a URI.');
        }
        filePart = {
          fileData: {
            fileUri: uploaded.uri,
            mimeType: body.mimeType,
          },
        };
      } else {
        filePart = {
          inlineData: {
            mimeType: body.mimeType,
            data: base64Clean,
          },
        };
      }

      const promptText = [
        `Analyze the uploaded document "${fileName}".`,
        question
          ? `Answer this specific question grounded strictly in the document: "${question}"`
          : 'Provide a thorough grounded breakdown of the document contents.',
        'Return:',
        '- suggestedTitle: concise title for saving as a study note',
        '- summary: clear 2-4 sentence executive overview grounded in the document',
        '- keyPoints: 4 to 10 concise bullet points capturing major facts, formulas, dates, or action items',
        '- structuredData: extracted structured metrics, headings, dates, tables, or entities as label/value pairs (up to 15 items)',
        '- answer: detailed, grounded response to the user question (or a structured section-by-section digest if no specific question was asked)',
        '- tags: 2 to 6 lowercase searchable tags',
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [filePart, { text: promptText }],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          systemInstruction:
            'You are a careful document analyst. Ground every claim, number, and answer strictly in the uploaded document. If information is not present in the file, state that explicitly.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestedTitle: { type: Type.STRING },
              summary: { type: Type.STRING },
              keyPoints: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              structuredData: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    value: { type: Type.STRING },
                  },
                  required: ['label', 'value'],
                },
              },
              answer: { type: Type.STRING },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['suggestedTitle', 'summary', 'keyPoints', 'structuredData', 'answer', 'tags'],
          },
        },
      });

      const jsonText = (response.text ?? '').trim();
      if (!jsonText) {
        res.status(502).json({ error: 'Document analyzer returned an empty response.' });
        return;
      }

      res.json(JSON.parse(jsonText));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to analyze uploaded file.';
      console.error('Analyze doc error:', message);
      res.status(500).json({ error: message });
    } finally {
      if (uploadedFileName) {
        try {
          await ai.files.delete({ name: uploadedFileName });
        } catch {
          // ignore cleanup failure
        }
      }
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isDev = process.env.NODE_ENV === 'development' || !fs.existsSync(distDir);

  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (result?.code) {
          const patched = result.code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR WebSocket disabled */'
            )
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return;'
            )
            .replace(
              'else throw new SendBeforeConnectError("invoke was called before connect");',
              'else return undefined;'
            );
          res.type('application/javascript').send(patched);
          return;
        }
      } catch {
        // fallback to default Vite middleware
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);

  // Live API WebSocket bridges
  const wssTranslate = new WebSocketServer({ noServer: true });
  const wssVoice = new WebSocketServer({ noServer: true });

  // 1. Live Speech-to-Speech Translation (gemini-3.5-live-translate-preview)
  wssTranslate.on('connection', async (clientWs, req) => {
    let session: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    try {
      const url = new URL(req.url || '/ws/live-translate', 'http://localhost');
      const targetLanguageCode = (url.searchParams.get('target') || 'es').slice(0, 16);
      const ai = getGenAIClient();

      session = await ai.live.connect({
        model: 'gemini-3.5-live-translate-preview',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          translationConfig: {
            targetLanguageCode,
            echoTargetLanguage: false,
          },
        },
        callbacks: {
          onopen: () => {
            safeSendWs(clientWs, { ready: true, targetLanguageCode });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              safeSendWs(clientWs, { inputTranscript: content.inputTranscription.text });
            }
            if (content?.outputTranscription?.text) {
              safeSendWs(clientWs, { outputTranscript: content.outputTranscription.text });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                safeSendWs(clientWs, { audio: part.inlineData.data });
              }
            }
            if (content?.interrupted) {
              safeSendWs(clientWs, { interrupted: true });
            }
          },
          onerror: (err) => {
            safeSendWs(clientWs, {
              error: err instanceof Error ? err.message : 'Live translation stream error.',
            });
          },
          onclose: () => {
            safeSendWs(clientWs, { closed: true });
          },
        },
      });
    } catch (err) {
      safeSendWs(clientWs, {
        error: err instanceof Error ? err.message : 'Failed to start live translation session.',
      });
      clientWs.close();
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session) return;
      try {
        const parsed = JSON.parse(raw.toString()) as { audio?: string };
        if (typeof parsed.audio === 'string' && parsed.audio.length > 0) {
          session.sendRealtimeInput({
            audio: { data: parsed.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        }
      } catch {
        // ignore malformed frames
      }
    });

    clientWs.on('close', () => {
      try {
        session?.close();
      } catch {
        // ignore close errors
      }
      session = null;
    });
  });

  // 2. Real-Time Voice Conversation (gemini-3.8-live)
  wssVoice.on('connection', async (clientWs, req) => {
    let session: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    try {
      const url = new URL(req.url || '/ws/live-voice', 'http://localhost');
      const voiceParam = url.searchParams.get('voice') || 'Zephyr';
      const voiceName = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'].includes(voiceParam)
        ? voiceParam
        : 'Zephyr';
      const noteContext = (url.searchParams.get('context') || '').slice(0, 1500);
      const ai = getGenAIClient();

      const systemInstruction = noteContext
        ? `You are a friendly, concise study and productivity voice assistant inside Scripta Atelier. The user currently has this note open:\n${noteContext}\nHelp them brainstorm, quiz, summarize, or refine their notes naturally in spoken conversation.`
        : 'You are a friendly, concise study and productivity voice assistant inside Scripta Atelier. Help the user brainstorm, quiz, summarize, or organize their handwritten notes and documents naturally in spoken conversation.';

      session = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction,
        },
        callbacks: {
          onopen: () => {
            safeSendWs(clientWs, { ready: true, voiceName });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              safeSendWs(clientWs, { inputTranscript: content.inputTranscription.text });
            }
            if (content?.outputTranscription?.text) {
              safeSendWs(clientWs, { outputTranscript: content.outputTranscription.text });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                safeSendWs(clientWs, { audio: part.inlineData.data });
              }
            }
            if (content?.interrupted) {
              safeSendWs(clientWs, { interrupted: true });
            }
          },
          onerror: (err) => {
            safeSendWs(clientWs, {
              error: err instanceof Error ? err.message : 'Live voice stream error.',
            });
          },
          onclose: () => {
            safeSendWs(clientWs, { closed: true });
          },
        },
      });
    } catch (err) {
      safeSendWs(clientWs, {
        error: err instanceof Error ? err.message : 'Failed to start live voice conversation.',
      });
      clientWs.close();
      return;
    }

    clientWs.on('message', (raw) => {
      if (!session) return;
      try {
        const parsed = JSON.parse(raw.toString()) as { audio?: string; text?: string };
        if (typeof parsed.audio === 'string' && parsed.audio.length > 0) {
          session.sendRealtimeInput({
            audio: { data: parsed.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (typeof parsed.text === 'string' && parsed.text.trim()) {
          session.sendRealtimeInput({ text: parsed.text.trim() });
        }
      } catch {
        // ignore malformed frames
      }
    });

    clientWs.on('close', () => {
      try {
        session?.close();
      } catch {
        // ignore close errors
      }
      session = null;
    });
  });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const pathname = new URL(request.url || '/', 'http://localhost').pathname;
      if (pathname === '/ws/live-translate') {
        wssTranslate.handleUpgrade(request, socket, head, (ws) => {
          wssTranslate.emit('connection', ws, request);
        });
      } else if (pathname === '/ws/live-voice') {
        wssVoice.handleUpgrade(request, socket, head, (ws) => {
          wssVoice.emit('connection', ws, request);
        });
      } else {
        socket.destroy();
      }
    } catch {
      socket.destroy();
    }
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Scripta Atelier server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
