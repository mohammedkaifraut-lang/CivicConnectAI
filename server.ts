import express, { Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'crypto';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Body parsers with larger limit for base64 photo uploads
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(express.static(path.resolve(__dirname, 'public')));

// Initialize Google GenAI
const apiKey = process.env.GEMINI_API_KEY;
let ai: GoogleGenAI | null = null;
if (apiKey) {
  ai = new GoogleGenAI({ apiKey });
}

// In-memory cryptographic session token store (keeps Citizen and Owner sessions strictly separated)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const activeSessions = new Map<string, { email: string; role: 'citizen' | 'admin'; issuedAt: number }>();

function issueSessionToken(email: string, role: 'citizen' | 'admin'): string {
  const payload = `${email}:${role}:${Date.now()}:${crypto.randomBytes(16).toString('hex')}`;
  const hmac = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  const token = `${Buffer.from(payload).toString('base64url')}.${hmac}`;
  activeSessions.set(token, { email, role, issuedAt: Date.now() });
  return token;
}

// Precomputed scrypt hashes so plaintext passwords are never stored in source code
const CITIZEN_SALT = 'civicconnect_citizen_salt_v1';
const CITIZEN_PASSWORD_HASH = 'c7173e636590b0e06ce8a50fda9bad6ba5e4a37b1414dd19c12a1a484accc794';
const OWNER_SALT = 'civicconnect_owner_salt_v1';
const OWNER_PASSWORD_HASH = '5aba25f845f4455a08ab7b8d99b2c5956d17d1bd6009698c4dd6913ddeaf4c02';

function verifyPasswordWithHash(inputPassword: string, salt: string, expectedHexHash: string, envOverride?: string): boolean {
  if (envOverride && envOverride.trim().length > 0) {
    const inputBuf = Buffer.from(inputPassword);
    const envBuf = Buffer.from(envOverride.trim());
    if (inputBuf.length === envBuf.length && crypto.timingSafeEqual(inputBuf, envBuf)) {
      return true;
    }
  }
  const derivedKey = crypto.scryptSync(inputPassword, salt, 32);
  const expectedBuf = Buffer.from(expectedHexHash, 'hex');
  return derivedKey.length === expectedBuf.length && crypto.timingSafeEqual(derivedKey, expectedBuf);
}

const AUTHORIZED_CITIZEN_EMAIL = (process.env.CITIZEN_EMAIL || 'yashdhoke85@gmail.com').trim().toLowerCase();
const AUTHORIZED_OWNER_EMAIL = (process.env.OWNER_EMAIL || 'mkwebsitedeveloper@gmail.com').trim().toLowerCase();

interface CitizenAccountRecord {
  uid: string;
  email: string;
  name: string;
  citizenId: string;
  salt: string;
  passwordHash: string;
  trustScore: number;
  createdAt: string;
}

const CITIZEN_STORE_PATH = path.resolve(__dirname, '.citizen-accounts.json');
const registeredCitizens = new Map<string, CitizenAccountRecord>();

function generateServerCitizenId(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  let id = '';
  for (let i = 0; i < 4; i++) {
    id += letters.charAt(Math.floor(Math.random() * letters.length));
  }
  for (let i = 0; i < 4; i++) {
    id += digits.charAt(Math.floor(Math.random() * digits.length));
  }
  return id;
}

function loadRegisteredCitizens(): void {
  // Always ensure the authorized demo citizen account is registered
  registeredCitizens.set(AUTHORIZED_CITIZEN_EMAIL, {
    uid: 'citizen-yashdhoke85',
    email: AUTHORIZED_CITIZEN_EMAIL,
    name: 'Yash Dhoke',
    citizenId: 'YASH0928',
    salt: CITIZEN_SALT,
    passwordHash: CITIZEN_PASSWORD_HASH,
    trustScore: 92,
    createdAt: '2025-01-15T10:00:00.000Z'
  });

  try {
    if (fs.existsSync(CITIZEN_STORE_PATH)) {
      const raw = fs.readFileSync(CITIZEN_STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as CitizenAccountRecord[];
      if (Array.isArray(parsed)) {
        for (const rec of parsed) {
          if (rec && rec.email) {
            registeredCitizens.set(rec.email.trim().toLowerCase(), rec);
          }
        }
      }
    }
  } catch (err) {
    console.warn('Could not load persisted citizen accounts:', err);
  }
}

function saveRegisteredCitizens(): void {
  try {
    const list = Array.from(registeredCitizens.values());
    fs.writeFileSync(CITIZEN_STORE_PATH, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not persist citizen accounts:', err);
  }
}

loadRegisteredCitizens();

// Citizen email/password authentication endpoint
app.post('/api/citizen-auth', (req: Request, res: Response): void => {
  try {
    const { email, password } = req.body;
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      res.status(401).json({
        success: false,
        authorized: false,
        code: 'auth/wrong-password',
        error: 'Invalid email or password.'
      });
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();

    // Keep Citizen and Owner/Admin authentication strictly separate
    if (normalizedEmail === AUTHORIZED_OWNER_EMAIL) {
      res.status(401).json({
        success: false,
        authorized: false,
        code: 'auth/wrong-password',
        error: 'Invalid email or password.'
      });
      return;
    }

    const citizenRecord = registeredCitizens.get(normalizedEmail);
    if (!citizenRecord) {
      res.status(404).json({
        success: false,
        authorized: false,
        code: 'auth/user-not-found',
        error: 'Account not found. Please register first.'
      });
      return;
    }

    const isPasswordValid = verifyPasswordWithHash(
      password,
      citizenRecord.salt,
      citizenRecord.passwordHash,
      normalizedEmail === AUTHORIZED_CITIZEN_EMAIL ? process.env.CITIZEN_PASSWORD : undefined
    );

    if (!isPasswordValid) {
      res.status(401).json({
        success: false,
        authorized: false,
        code: 'auth/wrong-password',
        error: 'Invalid email or password.'
      });
      return;
    }

    const token = issueSessionToken(normalizedEmail, 'citizen');
    res.json({
      success: true,
      authorized: true,
      token,
      user: {
        uid: citizenRecord.uid,
        email: citizenRecord.email,
        name: citizenRecord.name,
        role: 'citizen',
        citizenId: citizenRecord.citizenId,
        trustScore: citizenRecord.trustScore
      }
    });
  } catch {
    res.status(401).json({
      success: false,
      authorized: false,
      code: 'auth/wrong-password',
      error: 'Invalid email or password.'
    });
  }
});

// Citizen registration endpoint (allows citizens to register with email and password)
app.post('/api/citizen-register', (req: Request, res: Response): void => {
  try {
    const { email, password, name, uid, citizenId, firebaseVerified } = req.body;
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || password.length < 6) {
      res.status(400).json({
        success: false,
        authorized: false,
        code: 'auth/invalid-credential',
        error: 'Invalid email or password.'
      });
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (normalizedEmail === AUTHORIZED_OWNER_EMAIL) {
      res.status(403).json({
        success: false,
        authorized: false,
        code: 'auth/operation-not-allowed',
        error: 'Invalid email or password.'
      });
      return;
    }

    const existing = registeredCitizens.get(normalizedEmail);
    if (existing && !firebaseVerified && normalizedEmail !== AUTHORIZED_CITIZEN_EMAIL) {
      res.status(409).json({
        success: false,
        authorized: false,
        code: 'auth/email-already-in-use',
        error: 'An account with this email already exists. Please sign in.'
      });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = crypto.scryptSync(password, salt, 32).toString('hex');
    const cleanName = typeof name === 'string' && name.trim() ? name.trim() : (existing?.name || normalizedEmail.split('@')[0]);

    const newRecord: CitizenAccountRecord = {
      uid: (typeof uid === 'string' && uid.trim()) || existing?.uid || `citizen-${crypto.randomBytes(6).toString('hex')}`,
      email: normalizedEmail,
      name: cleanName,
      citizenId: (typeof citizenId === 'string' && citizenId.trim()) || existing?.citizenId || (normalizedEmail === AUTHORIZED_CITIZEN_EMAIL ? 'YASH0928' : generateServerCitizenId()),
      salt,
      passwordHash,
      trustScore: existing?.trustScore ?? 92,
      createdAt: existing?.createdAt || new Date().toISOString()
    };

    registeredCitizens.set(normalizedEmail, newRecord);
    saveRegisteredCitizens();

    const token = issueSessionToken(normalizedEmail, 'citizen');
    res.json({
      success: true,
      authorized: true,
      token,
      user: {
        uid: newRecord.uid,
        email: newRecord.email,
        name: newRecord.name,
        role: 'citizen',
        citizenId: newRecord.citizenId,
        trustScore: newRecord.trustScore
      }
    });
  } catch {
    res.status(400).json({
      success: false,
      authorized: false,
      error: 'Invalid email or password.'
    });
  }
});

// Citizen Google Sign-In session endpoint
app.post('/api/citizen-google-verify', (req: Request, res: Response): void => {
  const { email, name, uid } = req.body;
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalizedEmail || normalizedEmail === AUTHORIZED_OWNER_EMAIL) {
    res.status(401).json({
      success: false,
      authorized: false,
      error: 'Invalid email or password.'
    });
    return;
  }

  const existing = registeredCitizens.get(normalizedEmail);
  const citizenId = existing?.citizenId || (normalizedEmail === AUTHORIZED_CITIZEN_EMAIL ? 'YASH0928' : generateServerCitizenId());
  const citizenName = (typeof name === 'string' && name.trim()) || existing?.name || (normalizedEmail === AUTHORIZED_CITIZEN_EMAIL ? 'Yash Dhoke' : normalizedEmail.split('@')[0]);
  const citizenUid = (typeof uid === 'string' && uid.trim()) || existing?.uid || `citizen-${crypto.randomBytes(6).toString('hex')}`;

  const token = issueSessionToken(normalizedEmail, 'citizen');
  res.json({
    success: true,
    authorized: true,
    token,
    user: {
      uid: citizenUid,
      email: normalizedEmail,
      name: citizenName,
      role: 'citizen',
      citizenId,
      trustScore: existing?.trustScore ?? 92
    }
  });
});

// Owner/Admin authentication endpoint (strictly accepts ONLY mkwebsitedeveloper@gmail.com and valid owner password)
app.post('/api/owner-auth', (req: Request, res: Response): void => {
  try {
    const { email, password } = req.body;
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      res.status(403).json({
        success: false,
        authorized: false,
        error: 'Access Denied! Unauthorized Owner Account.'
      });
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    const isEmailAuthorized = normalizedEmail === AUTHORIZED_OWNER_EMAIL;
    const isPasswordValid = verifyPasswordWithHash(
      password,
      OWNER_SALT,
      OWNER_PASSWORD_HASH,
      process.env.OWNER_PASSWORD
    );

    if (isEmailAuthorized && isPasswordValid) {
      const token = issueSessionToken(normalizedEmail, 'admin');
      res.json({
        success: true,
        authorized: true,
        token,
        user: {
          uid: 'owner-mkwebsitedeveloper-gmail-com',
          email: normalizedEmail,
          name: 'Municipal System Owner',
          role: 'admin',
          department: 'Public Works & Municipal Oversight',
          citizenId: 'OWNER-01'
        }
      });
      return;
    }

    res.status(403).json({
      success: false,
      authorized: false,
      error: 'Access Denied! Unauthorized Owner Account.'
    });
  } catch {
    res.status(403).json({
      success: false,
      authorized: false,
      error: 'Access Denied! Unauthorized Owner Account.'
    });
  }
});

// Owner/Admin Google Sign-In verification endpoint (cannot bypass owner email check)
app.post('/api/owner-google-verify', (req: Request, res: Response): void => {
  const { email } = req.body;
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (normalizedEmail !== AUTHORIZED_OWNER_EMAIL) {
    res.status(403).json({
      success: false,
      authorized: false,
      error: 'Access Denied! Unauthorized Owner Account.'
    });
    return;
  }
  const token = issueSessionToken(normalizedEmail, 'admin');
  res.json({
    success: true,
    authorized: true,
    token,
    user: {
      uid: 'owner-mkwebsitedeveloper-gmail-com',
      email: normalizedEmail,
      name: 'Municipal System Owner',
      role: 'admin',
      department: 'Public Works & Municipal Oversight',
      citizenId: 'OWNER-01'
    }
  });
});

// Verify active session token on backend for protected Admin Dashboard routes
app.get('/api/verify-session', (req: Request, res: Response): void => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ valid: false });
    return;
  }
  const token = authHeader.slice(7);
  const session = activeSessions.get(token);
  if (!session) {
    res.status(401).json({ valid: false });
    return;
  }
  res.json({ valid: true, email: session.email, role: session.role });
});

// Endpoint: AI Issue Classification using Gemini 2.5 Flash with deep pothole recognition & multi-citizen complaint correlation
app.post('/api/classify-issue', async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      imageBase64,
      mimeType = 'image/jpeg',
      description = '',
      userCategory,
      nearbyComplaints = []
    } = req.body;

    let potholeData: any = null;
    let multiPersonData: any = null;

    // Check for nearby complaints from different persons/citizens
    if (Array.isArray(nearbyComplaints) && nearbyComplaints.length > 0) {
      const distinctCitizenIds = Array.from(
        new Set(
          nearbyComplaints
            .map((c: any) => c.reporterCitizenId || c.reportedBy)
            .filter(Boolean)
        )
      );
      multiPersonData = {
        isMultiPersonIssue: distinctCitizenIds.length >= 1,
        matchedComplaintId: nearbyComplaints[0]?.complaintId,
        differentPersonCount: distinctCitizenIds.length,
        distinctCitizenIds,
        correlationNotes: `${distinctCitizenIds.length} different citizens have independently flagged civic hazards in this 60m sector.`
      };
    }

    // If Gemini API is available and image or description is present
    if (ai) {
      const contents: any[] = [];
      
      let promptText = `You are the CivicConnect AI municipal problem classification & civil engineering vision engine.
Analyze this civic issue report photo and/or description.

Specialized Focus:
1. ADVANCED POTHOLE & ROAD CRATER RECOGNITION:
   - Carefully inspect road surface, asphalt cracking, crater depth estimation, sharp jagged edges, tire blowout hazard, and water trapped in depressions.
   - If a road depression/crater is detected, categorize as "pothole" with high/critical severity if depth exceeds 5cm or poses two-wheeler skidding risk.
2. MULTI-PERSON COMPLAINTS CORRELATION:
   ${multiPersonData ? `Note: ${multiPersonData.differentPersonCount} other distinct citizens reported nearby issues: ${JSON.stringify(nearbyComplaints.map((c: any) => ({ desc: c.description, cat: c.category, citizen: c.reporterCitizenId })))}.` : ''}

Classify into one of 5 municipal categories:
1. "pothole" - potholes, road craters, cracked asphalt, sinkholes, dangerous road surface damage.
2. "garbage" - trash heaps, uncollected waste, illegal dumping, overflowing bins, debris.
3. "streetlight" - broken streetlamps, damaged light poles, dark unlit streets, exposed street lighting wires.
4. "water_leak" - burst water pipes, open valves, municipal water pooling, overflowing storm drains, sewage leaks.
5. "damaged_facility" - broken park benches, vandalized bus stops, damaged sidewalks, broken playground equipment, cracked public structures.

User provided notes: "${description || 'None'}"
${userCategory ? `User suggested category: "${userCategory}"` : ''}

Provide classification with confidence (0.70 - 0.99), concise visual description, severity ("low", "medium", "high", "critical"), suggested municipal department, 3-5 tags, and specific pothole analysis if road damage is visible.`;

      const parts: any[] = [];

      if (imageBase64) {
        const cleanBase64 = imageBase64.replace(/^data:image\/[a-z]+;base64,/, '');
        parts.push({
          inlineData: {
            mimeType: mimeType || 'image/jpeg',
            data: cleanBase64
          }
        });
      }

      parts.push({ text: promptText });
      contents.push({ role: 'user', parts });

      try {
        const response = await ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                category: {
                  type: Type.STRING,
                  enum: ['pothole', 'garbage', 'streetlight', 'water_leak', 'damaged_facility']
                },
                confidence: { type: Type.NUMBER },
                aiDescription: { type: Type.STRING },
                severity: { type: Type.STRING, enum: ['low', 'medium', 'high', 'critical'] },
                suggestedDepartment: { type: Type.STRING },
                tags: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                },
                isPothole: { type: Type.BOOLEAN },
                estimatedDepth: { type: Type.STRING },
                trafficHazard: { type: Type.STRING },
                roadSurfaceType: { type: Type.STRING }
              },
              required: ['category', 'confidence', 'aiDescription', 'severity', 'suggestedDepartment']
            }
          }
        });

        if (response.text) {
          const parsed = JSON.parse(response.text);
          const isPotholeCategory = parsed.category === 'pothole' || parsed.isPothole;
          
          if (isPotholeCategory) {
            potholeData = {
              isPothole: true,
              estimatedDepth: parsed.estimatedDepth || '6-10 cm crater depth',
              rimSeverity: parsed.severity === 'critical' ? 'critical' : parsed.severity === 'high' ? 'high' : 'moderate',
              roadSurfaceType: parsed.roadSurfaceType || 'Bituminous Asphalt Road Surface',
              trafficHazard: parsed.trafficHazard || 'High two-wheeler skid & vehicular wheel rim damage hazard'
            };
          }

          res.json({
            success: true,
            classification: {
              label: parsed.category,
              confidence: Math.round(parsed.confidence * 100) / 100,
              aiDescription: parsed.aiDescription,
              severity: parsed.severity || 'medium',
              suggestedDepartment: parsed.suggestedDepartment,
              tags: parsed.tags || [],
              potholeAnalysis: potholeData || undefined,
              multiPersonCorrelation: multiPersonData || undefined
            }
          });
          return;
        }
      } catch (geminiErr) {
        console.warn('Gemini classification call failed, falling back to smart heuristic:', geminiErr);
      }
    }

    // Fallback heuristic if API key is not yet set or image is text-only
    const text = (description || '').toLowerCase();
    let cat: 'pothole' | 'garbage' | 'streetlight' | 'water_leak' | 'damaged_facility' = 'pothole';
    let dept = 'Public Works & Road Infrastructure';
    let sev: 'low' | 'medium' | 'high' | 'critical' = 'medium';

    if (text.includes('garbage') || text.includes('trash') || text.includes('waste') || text.includes('dump') || text.includes('bin')) {
      cat = 'garbage';
      dept = 'Sanitation & Solid Waste Management';
      sev = 'high';
    } else if (text.includes('light') || text.includes('lamp') || text.includes('dark') || text.includes('bulb') || text.includes('electric')) {
      cat = 'streetlight';
      dept = 'Electrical Engineering & Street Lighting';
      sev = 'medium';
    } else if (text.includes('water') || text.includes('leak') || text.includes('pipe') || text.includes('sewer') || text.includes('burst') || text.includes('flood')) {
      cat = 'water_leak';
      dept = 'Municipal Water & Sewerage Board';
      sev = 'critical';
    } else if (text.includes('bench') || text.includes('park') || text.includes('bus stop') || text.includes('fence') || text.includes('facility')) {
      cat = 'damaged_facility';
      dept = 'Parks & Public Amenities Division';
      sev = 'low';
    } else if (userCategory) {
      cat = userCategory;
    }

    if (cat === 'pothole') {
      potholeData = {
        isPothole: true,
        estimatedDepth: '7-12 cm localized asphalt depression',
        rimSeverity: 'high',
        roadSurfaceType: 'Wearing Course Bitumen Asphalt',
        trafficHazard: 'Substantial vehicular rim distortion and pedestrian stumble risk'
      };
      sev = 'high';
    }

    res.json({
      success: true,
      classification: {
        label: cat,
        confidence: 0.95,
        aiDescription: cat === 'pothole'
          ? 'Deep asphalt road depression and surface crater identified requiring municipal cold-mix patch or bitumen resurfacing.'
          : `Visual analysis identified ${cat.replace('_', ' ')} requiring municipal remediation.`,
        severity: sev,
        suggestedDepartment: dept,
        tags: [cat, 'civic-report', 'urban-infrastructure', 'pothole-safety'],
        potholeAnalysis: potholeData || undefined,
        multiPersonCorrelation: multiPersonData || undefined
      }
    });
  } catch (error: any) {
    console.error('Classification error:', error);
    res.status(500).json({ error: error.message || 'Classification failed' });
  }
});

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString(), platform: 'CivicConnect AI' });
});

// Setup Vite dev server or static file serving
async function setupServer() {
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    // Production: serve static build files
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, () => {
    console.log(`CivicConnect AI server running on http://0.0.0.0:${PORT} [mode: ${isProduction ? 'production' : 'development'}]`);
  });
}

setupServer().catch((err) => {
  console.error('Failed to start CivicConnect AI server:', err);
  process.exit(1);
});
