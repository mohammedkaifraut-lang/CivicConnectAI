import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut as fbSignOut,
  onAuthStateChanged,
  type User as FirebaseUser
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  getDocs,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  onSnapshot,
  updateDoc,
  serverTimestamp,
  type DocumentData
} from 'firebase/firestore';
import {
  getStorage,
  ref as storageRef,
  uploadBytes,
  uploadString,
  getDownloadURL
} from 'firebase/storage';
import type { Complaint, UserProfile, ComplaintStatus, ComplaintCategory, PredictiveHotspot, WardId } from '../types';
import { WARDS_DATA, STATUS_CONFIG } from '../types';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId || undefined);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();

// Deep sanitization helper to strip JavaScript undefined fields so Firestore writes never fail
export function sanitizeForFirestore<T>(data: T): T {
  if (data === undefined) {
    return undefined as unknown as T;
  }
  if (data === null || typeof data !== 'object') {
    return data;
  }
  if (Array.isArray(data)) {
    return data
      .filter((item) => item !== undefined)
      .map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) {
      clean[key] = sanitizeForFirestore(value);
    }
  }
  return clean as T;
}

// Client-side image compression helper to keep payloads fast and lightweight
export async function compressImage(
  fileOrBase64: File | Blob | string,
  maxWidth = 1280,
  maxHeight = 960,
  quality = 0.85
): Promise<{ blob: Blob; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      let { width, height } = img;
      if (width > maxWidth || height > maxHeight) {
        const ratio = Math.min(maxWidth / width, maxHeight / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context not available'));
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);

      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve({ blob, dataUrl });
          } else {
            reject(new Error('Blob conversion failed'));
          }
        },
        'image/jpeg',
        quality
      );
    };

    img.onerror = (err) => reject(err);

    if (typeof fileOrBase64 === 'string') {
      img.src = fileOrBase64;
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        img.src = e.target?.result as string;
      };
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(fileOrBase64);
    }
  });
}

// Upload complaint photo to Firebase Storage with resilient URL fallback
export async function uploadComplaintPhoto(
  fileOrDataUrl: File | Blob | string,
  uid: string = 'anonymous'
): Promise<string> {
  // If it's already an absolute HTTP/HTTPS URL (e.g. Unsplash sample), return as-is
  if (typeof fileOrDataUrl === 'string' && (fileOrDataUrl.startsWith('http://') || fileOrDataUrl.startsWith('https://'))) {
    return fileOrDataUrl;
  }

  try {
    const { blob, dataUrl } = await compressImage(fileOrDataUrl);
    const filename = `complaints/${uid}/${Date.now()}-${Math.random().toString(36).substring(2, 8)}.jpg`;
    const fileRef = storageRef(storage, filename);

    const snapshot = await uploadBytes(fileRef, blob, {
      contentType: 'image/jpeg',
      customMetadata: {
        uploadedBy: uid,
        createdAt: new Date().toISOString()
      }
    });

    const downloadUrl = await getDownloadURL(snapshot.ref);
    return downloadUrl;
  } catch (storageError) {
    console.warn('Firebase Storage upload failed, utilizing compressed web asset payload fallback:', storageError);
    // Return compressed dataUrl so submission never fails
    if (typeof fileOrDataUrl === 'string' && fileOrDataUrl.startsWith('data:image')) {
      try {
        const { dataUrl } = await compressImage(fileOrDataUrl, 800, 600, 0.75);
        return dataUrl;
      } catch {
        return fileOrDataUrl;
      }
    }
    return typeof fileOrDataUrl === 'string' ? fileOrDataUrl : 'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=800&q=80';
  }
}

// Generate unique 8-character Citizen ID: 4 uppercase letters + 4 digits (e.g. QLMT4821)
export function generateCitizenId(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // omitting easily confused letters like I, O
  const digits = '23456789'; // omitting 0, 1 for clarity
  let id = '';
  for (let i = 0; i < 4; i++) {
    id += letters.charAt(Math.floor(Math.random() * letters.length));
  }
  for (let i = 0; i < 4; i++) {
    id += digits.charAt(Math.floor(Math.random() * digits.length));
  }
  return id;
}

// User Profile Firestore handlers
export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    return null;
  } catch (err) {
    console.error('Error fetching user profile:', err);
    return null;
  }
}

export async function createUserProfileDoc(profile: UserProfile): Promise<void> {
  const userRef = doc(db, 'users', profile.uid);
  const cleanProfile = sanitizeForFirestore({
    ...profile,
    createdAt: profile.createdAt || new Date().toISOString()
  });
  await setDoc(userRef, cleanProfile, { merge: true });
}

// Upvote a complaint (toggle)
export async function toggleUpvoteComplaint(complaintId: string, uid: string): Promise<{ upvoted: boolean; newCount: number }> {
  const complaintRef = doc(db, 'complaints', complaintId);
  const snap = await getDoc(complaintRef);
  if (!snap.exists()) {
    throw new Error('Complaint not found');
  }
  const data = snap.data() as Complaint;
  const currentUpvotes = data.upvotes || [];
  const hasUpvoted = currentUpvotes.includes(uid);
  
  let newUpvotes: string[];
  if (hasUpvoted) {
    newUpvotes = currentUpvotes.filter(id => id !== uid);
  } else {
    newUpvotes = [...currentUpvotes, uid];
  }

  // Recalculate priority score dynamically
  const baseWeight = getCategoryBaseWeight(data.category);
  const duplicateCount = data.duplicateOf ? 1 : 0;
  const aiSeverityBonus = data.aiClassification?.severity === 'critical' ? 25 : data.aiClassification?.severity === 'high' ? 15 : 5;
  const priorityScore = Math.min(100, Math.round(baseWeight + (newUpvotes.length * 8) + (duplicateCount * 12) + aiSeverityBonus));

  await updateDoc(complaintRef, {
    upvotes: newUpvotes,
    priorityScore,
    updatedAt: new Date().toISOString()
  });

  return { upvoted: !hasUpvoted, newCount: newUpvotes.length };
}

// Confirm Citizen Resolution Feedback
export async function submitResolutionFeedback(
  complaintId: string, 
  confirmed: boolean, 
  feedbackNotes?: string
): Promise<void> {
  const complaintRef = doc(db, 'complaints', complaintId);
  await updateDoc(complaintRef, {
    citizenConfirmedResolution: confirmed,
    citizenFeedbackNotes: feedbackNotes || (confirmed ? 'Citizen verified resolution on-site.' : 'Citizen flagged issue as still unresolved.'),
    updatedAt: new Date().toISOString()
  });
}

// Helper: Calculate base weight for priority scoring
export function getCategoryBaseWeight(category: ComplaintCategory): number {
  switch (category) {
    case 'water_leak': return 75;
    case 'pothole': return 65;
    case 'streetlight': return 60;
    case 'garbage': return 50;
    case 'damaged_facility': return 45;
    default: return 50;
  }
}

// Calculate total priority score
export function calculatePriorityScore(
  category: ComplaintCategory,
  upvotesCount: number,
  isDuplicateOrNear: boolean,
  severity?: string
): number {
  const base = getCategoryBaseWeight(category);
  const upvoteBonus = Math.min(30, upvotesCount * 8);
  const dupBonus = isDuplicateOrNear ? 15 : 0;
  const severityBonus = severity === 'critical' ? 25 : severity === 'high' ? 15 : severity === 'medium' ? 8 : 0;
  return Math.min(100, Math.max(10, Math.round(base + upvoteBonus + dupBonus + severityBonus)));
}

// Check if a complaint matches deleted items to prevent resurfacing
export function isDeletedComplaint(c: Partial<Complaint>): boolean {
  if (
    c.complaintId &&
    (c.complaintId === 'seed-street-11' ||
      c.complaintId === 'seed-amenity-10' ||
      c.complaintId === 'seed-amenity-14' ||
      c.complaintId === 'seed-drain-02' ||
      c.complaintId === 'seed-street-07' ||
      c.complaintId === 'seed-street-06')
  ) {
    return true;
  }
  if (c.reporterCitizenId === 'RJSH5193') {
    return true;
  }
  const desc = (c.description || '').toLowerCase();
  if (desc.includes('damaged street illumination pole') || desc.includes('tilting dangerously towards the carriageway')) {
    return true;
  }
  if (desc.includes('five consecutive high-mast led') || (desc.includes('moshi toll naka') && desc.includes('streetlight'))) {
    return true;
  }
  if (desc.includes('snapped steel chain on children swing') || desc.includes('collapsed wooden park bench')) {
    return true;
  }
  if (desc.includes('shattered tempered safety glass') || desc.includes('vandalized led route display')) {
    return true;
  }
  if (desc.includes('heavy cast-iron storm drain grating cracked') || desc.includes('cast-iron storm drain grating')) {
    return true;
  }
  if (desc.includes('major four-way intersection traffic signal') || desc.includes('overhead luminaire blacked out')) {
    return true;
  }
  return false;
}

// Delete complaint document from Firestore
export async function deleteComplaintDoc(complaintId: string): Promise<void> {
  const docRef = doc(db, 'complaints', complaintId);
  await deleteDoc(docRef);
}

export const REAL_WIRE_BLAST_PHOTO = '/src/assets/images/wire_blast_photo_1796140155623.jpg';

const CANONICAL_WIRE_BLAST_COMPLAINT: Complaint = {
  complaintId: 'seed-electric-wire-01',
  reportedBy: 'seed-citizen-99',
  reporterName: 'Devendra Patil',
  reporterCitizenId: 'ELEC9102',
  category: 'streetlight',
  ward: 'Ward B',
  description: '🚨 CRITICAL EMERGENCY: High-tension 11kV overhead electric wire snapped and bursting with live electrical sparks and smoke across Chinchwad Station Road, threatening pedestrians and vehicles.',
  photoUrl: REAL_WIRE_BLAST_PHOTO,
  location: {
    lat: 18.6308,
    lng: 73.7865,
    address: 'Chinchwad Station Road, Opp. Mahavir Garden & Auto Stand',
    city: 'PCMC Metro',
    ward: 'Ward B'
  },
  aiClassification: {
    label: 'streetlight',
    confidence: 0.99,
    aiDescription: 'CRITICAL LIFE-SAFETY HAZARD: High-voltage overhead electrical feeder conductor ruptured and actively discharging heavy electrical arcs onto roadway. Imminent danger of electrocution, fire outbreak, and transformer explosion.',
    severity: 'critical',
    tags: ['electric-wire-burst', 'live-arcing-wire', 'high-voltage-hazard', 'electrocution-risk', 'emergency-dispatch'],
    suggestedDepartment: 'Electrical Engineering & Street Lighting'
  },
  priorityScore: 99,
  status: 'in_progress',
  assignedDepartment: 'Electrical Engineering & Street Lighting',
  adminRemarks: '🚨 SQUAD ON-SITE: Lineman rapid response unit dispatched. Substation feeder #4 isolated to prevent electrocution.',
  upvotes: ['seed-citizen-1', 'seed-citizen-2', 'seed-citizen-3', 'seed-citizen-4', 'seed-citizen-5', 'seed-citizen-7', 'seed-citizen-8'],
  citizenConfirmedResolution: null,
  createdAt: new Date(Date.now() - 1000 * 60 * 25).toISOString(),
  updatedAt: new Date(Date.now() - 1000 * 60 * 5).toISOString(),
  statusTimeline: [
    { status: 'reported', timestamp: new Date(Date.now() - 1000 * 60 * 25).toISOString(), remarks: 'Emergency 11kV wire blast report logged by citizen ELEC9102' },
    { status: 'verified', timestamp: new Date(Date.now() - 1000 * 60 * 18).toISOString(), remarks: 'Municipal emergency hotline & police dispatch confirmed active electrical arcing' },
    { status: 'assigned', timestamp: new Date(Date.now() - 1000 * 60 * 12).toISOString(), remarks: 'Immediate Priority 1 work order issued to Emergency Electrical Rapid Unit' },
    { status: 'in_progress', timestamp: new Date(Date.now() - 1000 * 60 * 5).toISOString(), remarks: 'Feeder isolated; bucket truck and certified linemen securing live wire' }
  ]
};

// Pool of distinct, verified real-life photographs by category so no two complaints share an image
const REAL_CATEGORY_PHOTO_POOL: Record<ComplaintCategory, string[]> = {
  pothole: [
    'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=800&q=80',
    'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a7/Potholes_on_asphalt_road_20171023.jpg/960px-Potholes_on_asphalt_road_20171023.jpg',
    'https://images.unsplash.com/photo-1621905251189-08b45d6a269e?auto=format&fit=crop&w=800&q=80',
    'https://upload.wikimedia.org/wikipedia/commons/f/f9/Pothole_semi-permanent_repair_cut_edges.png',
    'https://images.unsplash.com/photo-1578983427937-26078ee3d9d3?auto=format&fit=crop&w=800&q=80'
  ],
  water_leak: [
    'https://images.unsplash.com/photo-1547683905-f686c993aae5?auto=format&fit=crop&w=800&q=80',
    'https://upload.wikimedia.org/wikipedia/commons/8/8f/Burst_water_main_%28geograph_2646387%29.jpg',
    'https://images.unsplash.com/photo-1583248369069-9d91f1640fe6?auto=format&fit=crop&w=800&q=80',
    'https://upload.wikimedia.org/wikipedia/commons/5/59/Flooded_street_in_New_Orleans.jpg'
  ],
  garbage: [
    'https://images.unsplash.com/photo-1530587191325-3db32d826c18?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1605600659908-0ef719419d41?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1611284446314-60a58ac0deb9?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1526951521990-620dc14c214b?auto=format&fit=crop&w=800&q=80'
  ],
  streetlight: [
    'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1542601906990-b4d3fb778b09?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1517457373958-b7bdd4587205?auto=format&fit=crop&w=800&q=80'
  ],
  damaged_facility: [
    'https://images.unsplash.com/photo-1584467735815-f778f274e296?auto=format&fit=crop&w=800&q=80',
    'https://images.unsplash.com/photo-1590674899484-d5640e854abe?auto=format&fit=crop&w=800&q=80'
  ]
};

function normalizeText(str?: string): string {
  return (str || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isWireBlastComplaint(c: Partial<Complaint>): boolean {
  const desc = normalizeText(c.description);
  const photo = (c.photoUrl || '').trim();
  return (
    desc.includes('11kv') ||
    desc.includes('overhead electric wire') ||
    desc.includes('wire snapped') ||
    desc.includes('wire blast') ||
    photo === '/11kv_wire_blast.svg' ||
    photo === REAL_WIRE_BLAST_PHOTO ||
    photo.includes('1509391365360') ||
    c.complaintId === 'seed-electric-wire-01' ||
    c.reporterCitizenId === 'ELEC9102'
  );
}

// Score complaint so we keep the best one from a duplicate group:
// Prioritizes ELEC9102 (In Progress, Priority 99) for wire blast, or highest progress status / most upvotes / oldest creation timestamp.
function getDuplicateRankScore(c: Complaint): number {
  let score = 0;
  if (c.reporterCitizenId === 'ELEC9102' || c.complaintId === 'seed-electric-wire-01') {
    score += 10000;
  }
  const statusStep = STATUS_CONFIG[c.status]?.step || 1;
  score += statusStep * 500;
  score += (c.upvotes?.length || 0) * 50;
  score += c.priorityScore || 0;
  return score;
}

// Deduplicate complaints and enforce unique real-life photographs (with REAL_WIRE_BLAST_PHOTO on ONLY the single wire blast complaint)
export function deduplicateAndNormalizeComplaints(
  complaints: Complaint[],
  ensureWireBlastPresent: boolean = false
): {
  kept: Complaint[];
  duplicatesToDelete: Complaint[];
  photoUpdates: Array<{ complaintId: string; photoUrl: string; resolvedPhotoUrl?: string }>;
  shouldCreateCanonicalWireBlast: boolean;
} {
  const groups = new Map<string, Complaint[]>();

  for (const comp of complaints) {
    if (isDeletedComplaint(comp)) {
      continue;
    }
    const normDesc = normalizeText(comp.description);
    const normAddr = normalizeText(comp.location?.address);
    const normPhoto = (comp.photoUrl || '').trim();

    let groupKey: string;
    if (isWireBlastComplaint(comp)) {
      groupKey = '__GROUP_11KV_WIRE_BLAST__';
    } else {
      groupKey = `desc:${normDesc}|addr:${normAddr}`;
      for (const [existingKey, existingList] of groups.entries()) {
        if (existingKey === '__GROUP_11KV_WIRE_BLAST__') continue;
        const sample = existingList[0];
        const sampleDesc = normalizeText(sample.description);
        const sampleAddr = normalizeText(sample.location?.address);
        const samplePhoto = (sample.photoUrl || '').trim();

        const sameTitleAndLocation = normDesc === sampleDesc && normAddr === sampleAddr;
        const sameImageAndDescription = normPhoto && normPhoto === samplePhoto && normDesc === sampleDesc;
        const sameExactTitle = normDesc.length > 15 && normDesc === sampleDesc;

        if (sameTitleAndLocation || sameImageAndDescription || sameExactTitle) {
          groupKey = existingKey;
          break;
        }
      }
    }

    if (!groups.has(groupKey)) {
      groups.set(groupKey, []);
    }
    groups.get(groupKey)!.push(comp);
  }

  const kept: Complaint[] = [];
  const duplicatesToDelete: Complaint[] = [];

  for (const [, group] of groups.entries()) {
    if (group.length === 1) {
      kept.push({ ...group[0] });
    } else {
      const sorted = [...group].sort((a, b) => {
        const diff = getDuplicateRankScore(b) - getDuplicateRankScore(a);
        if (diff !== 0) return diff;
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
      kept.push({ ...sorted[0] });
      for (let i = 1; i < sorted.length; i++) {
        duplicatesToDelete.push(sorted[i]);
      }
    }
  }

  let shouldCreateCanonicalWireBlast = false;
  let wireOwner = kept.find((c) => isWireBlastComplaint(c));
  if (!wireOwner && ensureWireBlastPresent) {
    wireOwner = { ...CANONICAL_WIRE_BLAST_COMPLAINT };
    kept.unshift(wireOwner);
    shouldCreateCanonicalWireBlast = true;
  }

  const usedPhotos = new Set<string>();
  const photoUpdates: Array<{ complaintId: string; photoUrl: string; resolvedPhotoUrl?: string }> = [];

  if (wireOwner) {
    usedPhotos.add(REAL_WIRE_BLAST_PHOTO);
    if (wireOwner.photoUrl !== REAL_WIRE_BLAST_PHOTO) {
      wireOwner.photoUrl = REAL_WIRE_BLAST_PHOTO;
      if (!shouldCreateCanonicalWireBlast) {
        photoUpdates.push({ complaintId: wireOwner.complaintId, photoUrl: REAL_WIRE_BLAST_PHOTO });
      }
    }
  }

  const CANONICAL_CITIZEN_PHOTOS: Record<string, string> = {
    WATR6631: 'https://images.unsplash.com/photo-1547683905-f686c993aae5?auto=format&fit=crop&w=800&q=80',
    AMIT8841: 'https://upload.wikimedia.org/wikipedia/commons/8/8f/Burst_water_main_%28geograph_2646387%29.jpg',
    BXWP9302: 'https://images.unsplash.com/photo-1583248369069-9d91f1640fe6?auto=format&fit=crop&w=800&q=80',
    QLMT4821: 'https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=800&q=80',
    SNEH3920: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a7/Potholes_on_asphalt_road_20171023.jpg/960px-Potholes_on_asphalt_road_20171023.jpg',
    VKRM4419: 'https://images.unsplash.com/photo-1621905251189-08b45d6a269e?auto=format&fit=crop&w=800&q=80',
    ROAD4491: 'https://upload.wikimedia.org/wikipedia/commons/f/f9/Pothole_semi-permanent_repair_cut_edges.png',
    HJKL7820: 'https://images.unsplash.com/photo-1530587191325-3db32d826c18?auto=format&fit=crop&w=800&q=80',
    ANKT7712: 'https://images.unsplash.com/photo-1605600659908-0ef719419d41?auto=format&fit=crop&w=800&q=80',
    WXZM8812: 'https://images.unsplash.com/photo-1611284446314-60a58ac0deb9?auto=format&fit=crop&w=800&q=80'
  };

  for (const comp of kept) {
    if (wireOwner && comp.complaintId === wireOwner.complaintId) {
      continue;
    }

    const originalPhoto = (comp.photoUrl || '').trim();
    let targetPhoto = originalPhoto;

    let updatedResolvedPhoto: string | undefined;
    if (comp.resolvedPhotoUrl && comp.resolvedPhotoUrl.includes('1541888946425')) {
      comp.resolvedPhotoUrl = 'https://images.unsplash.com/photo-1517457373958-b7bdd4587205?auto=format&fit=crop&w=800&q=80';
      updatedResolvedPhoto = comp.resolvedPhotoUrl;
    }

    const canonical = comp.reporterCitizenId ? CANONICAL_CITIZEN_PHOTOS[comp.reporterCitizenId] : undefined;
    if (canonical && !usedPhotos.has(canonical)) {
      targetPhoto = canonical;
    }

    const isForbiddenWireImg =
      targetPhoto === '/11kv_wire_blast.svg' ||
      targetPhoto === REAL_WIRE_BLAST_PHOTO ||
      targetPhoto.includes('1509391365360') ||
      targetPhoto.includes('1541888946425') ||
      !targetPhoto;

    if (isForbiddenWireImg || usedPhotos.has(targetPhoto)) {
      const pool = REAL_CATEGORY_PHOTO_POOL[comp.category] || REAL_CATEGORY_PHOTO_POOL.pothole;
      const available = pool.find((url) => !usedPhotos.has(url));
      if (available) {
        targetPhoto = available;
      } else {
        for (const catPool of Object.values(REAL_CATEGORY_PHOTO_POOL)) {
          const anyAvail = catPool.find((url) => !usedPhotos.has(url));
          if (anyAvail) {
            targetPhoto = anyAvail;
            break;
          }
        }
      }
    }

    usedPhotos.add(targetPhoto);
    if (targetPhoto !== originalPhoto || updatedResolvedPhoto) {
      comp.photoUrl = targetPhoto;
      photoUpdates.push({
        complaintId: comp.complaintId,
        photoUrl: targetPhoto,
        ...(updatedResolvedPhoto ? { resolvedPhotoUrl: updatedResolvedPhoto } : {})
      });
    }
  }

  kept.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return { kept, duplicatesToDelete, photoUpdates, shouldCreateCanonicalWireBlast };
}

let hasCleanedDuplicatesInSession = false;
let isCreatingWireBlast = false;

// One-time cleanup function that scans all complaints, removes duplicates & deleted items, and ensures the single real-photo wire blast complaint exists
export async function cleanupDuplicateComplaints(): Promise<number> {
  if (hasCleanedDuplicatesInSession) {
    return 0;
  }
  try {
    const snap = await getDocs(collection(db, 'complaints'));
    if (snap.empty) return 0;

    const all: Complaint[] = [];
    const deletedSeedIds: string[] = [];

    snap.forEach((docSnap) => {
      const c = { ...(docSnap.data() as Complaint), complaintId: docSnap.id };
      if (isDeletedComplaint(c)) {
        deletedSeedIds.push(docSnap.id);
      } else {
        all.push(c);
      }
    });

    const { duplicatesToDelete, photoUpdates, shouldCreateCanonicalWireBlast } =
      deduplicateAndNormalizeComplaints(all, true);
    const totalToRemove = duplicatesToDelete.length + deletedSeedIds.length;

    if (auth.currentUser) {
      hasCleanedDuplicatesInSession = true;
      for (const id of deletedSeedIds) {
        await deleteDoc(doc(db, 'complaints', id)).catch(() => {});
      }
      for (const dup of duplicatesToDelete) {
        await deleteDoc(doc(db, 'complaints', dup.complaintId)).catch(() => {});
      }
      for (const upd of photoUpdates) {
        const payload: Record<string, any> = { photoUrl: upd.photoUrl };
        if (upd.resolvedPhotoUrl) {
          payload.resolvedPhotoUrl = upd.resolvedPhotoUrl;
        }
        await updateDoc(doc(db, 'complaints', upd.complaintId), payload).catch(() => {});
      }
      if (shouldCreateCanonicalWireBlast && !isCreatingWireBlast) {
        isCreatingWireBlast = true;
        const { complaintId, ...wireData } = CANONICAL_WIRE_BLAST_COMPLAINT;
        await setDoc(doc(db, 'complaints', complaintId), wireData).catch(() => {});
        isCreatingWireBlast = false;
      }
    }

    console.log(`[CivicConnect Cleanup] Removed ${totalToRemove} duplicate/deleted complaint(s).`);
    return totalToRemove;
  } catch (err) {
    console.warn('Duplicate cleanup error:', err);
    return 0;
  }
}

// Check before saving a new complaint whether one with the same title/description + location (or same image + description) already exists
export function findDuplicateByTitleAndLocation(
  allComplaints: Complaint[],
  description: string,
  address: string,
  photoUrl?: string
): Complaint | null {
  const normDesc = normalizeText(description);
  const normAddr = normalizeText(address);
  const normPhoto = (photoUrl || '').trim();

  if (!normDesc) return null;

  for (const comp of allComplaints) {
    const compDesc = normalizeText(comp.description);
    const compAddr = normalizeText(comp.location?.address);
    const compPhoto = (comp.photoUrl || '').trim();

    if (compDesc === normDesc && compAddr === normAddr) {
      return comp;
    }
    if (normPhoto && compPhoto === normPhoto && compDesc === normDesc) {
      return comp;
    }
    if (compDesc === normDesc) {
      return comp;
    }
    if (isWireBlastComplaint({ description, photoUrl }) && isWireBlastComplaint(comp)) {
      return comp;
    }
  }
  return null;
}

// Subscribe to all complaints in real-time
export function subscribeAllComplaints(callback: (complaints: Complaint[]) => void) {
  const complaintsRef = collection(db, 'complaints');
  const q = query(complaintsRef, orderBy('createdAt', 'desc'));
  return onSnapshot(q, (snapshot) => {
    const rawList: Complaint[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const complaint = {
        ...data,
        complaintId: docSnap.id
      } as Complaint;

      if (isDeletedComplaint(complaint)) {
        if (auth.currentUser) {
          deleteDoc(docSnap.ref).catch(() => {});
        }
      } else {
        rawList.push(complaint);
      }
    });

    const { kept, duplicatesToDelete, photoUpdates, shouldCreateCanonicalWireBlast } =
      deduplicateAndNormalizeComplaints(rawList, true);
    if (auth.currentUser) {
      duplicatesToDelete.forEach((dup) => {
        deleteDoc(doc(db, 'complaints', dup.complaintId)).catch(() => {});
      });
      photoUpdates.forEach((upd) => {
        const payload: Record<string, any> = { photoUrl: upd.photoUrl };
        if (upd.resolvedPhotoUrl) payload.resolvedPhotoUrl = upd.resolvedPhotoUrl;
        updateDoc(doc(db, 'complaints', upd.complaintId), payload).catch(() => {});
      });
      if (shouldCreateCanonicalWireBlast && !isCreatingWireBlast) {
        isCreatingWireBlast = true;
        const { complaintId, ...wireData } = CANONICAL_WIRE_BLAST_COMPLAINT;
        setDoc(doc(db, 'complaints', complaintId), wireData)
          .catch(() => {})
          .finally(() => {
            isCreatingWireBlast = false;
          });
      }
    }

    callback(kept);
  }, (err) => {
    console.error('Complaints subscription error:', err);
  });
}

// Subscribe to citizen's own complaints in real-time
export function subscribeCitizenComplaints(uid: string, callback: (complaints: Complaint[]) => void) {
  const complaintsRef = collection(db, 'complaints');
  const q = query(complaintsRef, where('reportedBy', '==', uid));
  return onSnapshot(q, (snapshot) => {
    const rawList: Complaint[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const complaint = {
        ...data,
        complaintId: docSnap.id
      } as Complaint;

      if (isDeletedComplaint(complaint)) {
        if (auth.currentUser) {
          deleteDoc(docSnap.ref).catch(() => {});
        }
      } else {
        rawList.push(complaint);
      }
    });
    const { kept } = deduplicateAndNormalizeComplaints(rawList);
    kept.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    callback(kept);
  }, (err) => {
    console.error('Citizen complaints subscription error:', err);
  });
}

// Geospatial distance helper in meters (Haversine formula)
export function getDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // Earth radius in meters
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

// Check for nearby complaints in same category within radiusMeters (default 50m)
export function findNearbyDuplicates(
  allComplaints: Complaint[],
  category: ComplaintCategory,
  lat: number,
  lng: number,
  radiusMeters: number = 50
): Complaint[] {
  return allComplaints.filter((comp) => {
    if (comp.status === 'resolved') return false; // Ignore resolved issues
    if (comp.category !== category) return false;
    const dist = getDistanceMeters(lat, lng, comp.location.lat, comp.location.lng);
    return dist <= radiusMeters;
  });
}

// Update Citizen Trust Score (bounded 0 to 100, base 50)
export async function updateUserTrustScore(
  uid: string,
  delta: number,
  _reason?: string
): Promise<number> {
  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    let currentScore = 50;
    if (snap.exists()) {
      const data = snap.data() as UserProfile;
      currentScore = typeof data.trustScore === 'number' ? data.trustScore : 50;
    }
    const newScore = Math.max(0, Math.min(100, currentScore + delta));
    await updateDoc(userRef, {
      trustScore: newScore,
      updatedAt: new Date().toISOString()
    });
    return newScore;
  } catch (err) {
    console.warn('Could not update trust score in Firestore:', err);
    return 50 + delta;
  }
}

// Algorithm to group complaints by category and geospatial proximity (or ward) to detect predictive hotspots (3+ complaints)
export function computePredictiveHotspots(complaints: Complaint[]): PredictiveHotspot[] {
  const hotspots: PredictiveHotspot[] = [];
  const processedKeys = new Set<string>();

  // Category specific risk descriptions
  const riskMeta: Record<ComplaintCategory, {
    title: string;
    mrTitle: string;
    risk: 'critical' | 'high' | 'medium';
    desc: (count: number, loc: string) => string;
    mrDesc: (count: number, loc: string) => string;
    action: string;
    mrAction: string;
  }> = {
    water_leak: {
      title: 'Waterlogging & Flood Risk Hotspot',
      mrTitle: 'जलमय व पूर जोखीम संवेदनशील क्षेत्र',
      risk: 'critical',
      desc: (c, l) => `High cluster of ${c} recurring pipeline leaks & storm runoff blockages detected near ${l}. High probability of monsoon street flooding.`,
      mrDesc: (c, l) => `${l} जवळ ${c} वारंवार होणाऱ्या पाण्याच्या गळती व ड्रेनेज तुंबण्याच्या नोंदी. पावसाळ्यात रस्ता जलमय होण्याची तीव्र शक्यता.`,
      action: 'Deploy stormwater culvert desilting crew and replace aging mainline distribution valves.',
      mrAction: 'पावसाळी गटारे उपसा पथक तैनात करा व जुने मुख्य पाईपलाईन व्हॉल्व्ह बदला.'
    },
    pothole: {
      title: 'Pothole & Surface Degradation Zone',
      mrTitle: 'खड्डे व रस्ता धूप जोखीम पट्टा',
      risk: 'high',
      desc: (c, l) => `Cluster of ${c} asphalt depressions and potholes within 500m on ${l}. High vehicular suspension damage risk.`,
      mrDesc: (c, l) => `${l} वर ५०० मीटर परिसरात ${c} खड्ड्यांची नोंद. वाहनांचे नुकसान व अपघात जोखीम संभवते.`,
      action: 'Schedule comprehensive hot-mix bitumen resurfacing rather than temporary isolated patches.',
      mrAction: 'तात्पुरत्या पॅचवर्क ऐवजी संपूर्ण ५० मीटर रस्त्याचे डांबरीकरण (Resurfacing) पूर्ण करा.'
    },
    streetlight: {
      title: 'Dark Zone & Traffic Signal Hazard',
      mrTitle: 'अंधार क्षेत्र व वाहतूक सिग्नल बिघाड पट्टा',
      risk: 'critical',
      desc: (c, l) => `Recurring lighting circuit and signal feeder outages reported (${c} complaints) around ${l}. High pedestrian night collision risk.`,
      mrDesc: (c, l) => `${l} परिसरात वारंवार पथदिवे व सिग्नल बंद पडण्याच्या (${c} तक्रारी) नोंदी. रात्रीच्या वेळी अपघात जोखीम.`,
      action: 'Overhaul junction feeder pillar, replace burnt underground cables and install auto-switching solar backup.',
      mrAction: 'फीडर पिलर दुरुस्त करा, जळालेल्या भूगर्भीय केबल्स बदला व स्वयंचलित सौर बॅकअप बसवा.'
    },
    garbage: {
      title: 'Sanitation & Illegal Dumping Hazard',
      mrTitle: 'स्वच्छता व अनधिकृत कचरा साठा क्षेत्र',
      risk: 'high',
      desc: (c, l) => `Chronic waste pile accumulation (${c} reports) identified near ${l}. Public health & vector-borne disease hazard.`,
      mrDesc: (c, l) => `${l} जवळ कचरा साचण्याच्या (${c} तक्रारी) नोंदी. डास व साथीच्या आजारांचा धोका.`,
      action: 'Install 24/7 CCTV surveillance monitor, increase daily compactor collection rounds to twice daily.',
      mrAction: 'सीसीटीव्ही देखरेख कॅमेरे बसवा व कॉम्पॅक्टर व्हॅनच्या फेऱ्या दिवसातून दोनदा करा.'
    },
    damaged_facility: {
      title: 'Public Amenity Deterioration Zone',
      mrTitle: 'सार्वजनिक सुविधा नासधूस संवेदनशील क्षेत्र',
      risk: 'medium',
      desc: (c, l) => `Multiple reports (${c}) of damaged bus shelters and park benches on ${l}.`,
      mrDesc: (c, l) => `${l} परिसरातील बस थांबे व बाकड्यांच्या नासधुसीच्या (${c}) नोंदी.`,
      action: 'Dispatch civic infrastructure restoration squad and reinforce vandal-resistant tempered materials.',
      mrAction: 'नागरी पायाभूत सुविधा दुरुस्ती पथक पाठवा व मजबूत साहित्याचा वापर करा.'
    }
  };

  // Group by (category + ward) or geospatial proximity (within 600 meters)
  const categoryGroups: Record<string, Complaint[]> = {};
  complaints.forEach((c) => {
    const key = `${c.category}_${c.ward || 'Ward A'}`;
    if (!categoryGroups[key]) categoryGroups[key] = [];
    categoryGroups[key].push(c);
  });

  Object.entries(categoryGroups).forEach(([key, list]) => {
    // If 2 or more complaints in this group, create predictive hotspot
    if (list.length >= 2) {
      const [category, wardStr] = key.split('_') as [ComplaintCategory, WardId];
      const wardInfo = WARDS_DATA.find((w) => w.id === wardStr) || WARDS_DATA[0];
      
      // Calculate center of cluster
      const avgLat = list.reduce((sum, item) => sum + item.location.lat, 0) / list.length;
      const avgLng = list.reduce((sum, item) => sum + item.location.lng, 0) / list.length;
      const meta = riskMeta[category] || riskMeta.pothole;
      const locName = list[0].location.address.split(',')[0] || wardInfo.name;

      hotspots.push({
        id: `hotspot-${key}`,
        category,
        title: meta.title,
        marathiTitle: meta.mrTitle,
        riskLevel: list.length >= 3 ? 'critical' : meta.risk,
        complaintCount: list.length,
        centerLat: avgLat,
        centerLng: avgLng,
        radiusMeters: 420 + (list.length * 60),
        affectedWard: wardStr,
        description: meta.desc(list.length, locName),
        marathiDescription: meta.mrDesc(list.length, locName),
        recommendedAction: meta.action,
        marathiRecommendedAction: meta.mrAction
      });
    }
  });

  return hotspots;
}
