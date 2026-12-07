import React, { createContext, useContext, useEffect, useState, useRef, ReactNode } from 'react';
import {
  User as FirebaseUser,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut
} from 'firebase/auth';
import { doc, setDoc, collection, query, where, getDocs } from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  sanitizeForFirestore,
  fetchUserProfile,
  generateCitizenId
} from '../lib/firebase';
import type { UserProfile } from '../types';

interface AuthContextType {
  currentUser: FirebaseUser | null;
  userProfile: UserProfile | null;
  isAdmin: boolean;
  isCitizen: boolean;
  loading: boolean;
  newCitizenIdCelebration: string | null;
  dismissCitizenIdCelebration: () => void;
  signInWithEmail: (email: string, pass: string) => Promise<void>;
  signUpWithEmail: (email: string, pass: string, name: string) => Promise<string>;
  signInWithGoogle: () => Promise<void>;
  signInOwnerWithEmail: (email: string, pass: string) => Promise<void>;
  signInAdminWithEmail: (email: string, pass: string) => Promise<void>;
  signInAdminWithGoogle: () => Promise<void>;
  signInAsDemoAdmin: () => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AUTHORIZED_OWNER_EMAIL = 'mkwebsitedeveloper@gmail.com';
const AUTHORIZED_CITIZEN_EMAIL = 'yashdhoke85@gmail.com';

function createSessionFirebaseUser(profile: UserProfile): FirebaseUser {
  return {
    uid: profile.uid,
    email: profile.email,
    displayName: profile.name,
    photoURL: profile.avatarUrl || null,
    emailVerified: true,
    isAnonymous: false,
    metadata: {},
    providerData: [],
    refreshToken: '',
    tenantId: null,
    delete: async () => {},
    getIdToken: async () => '',
    getIdTokenResult: async () => ({} as any),
    reload: async () => {},
    toJSON: () => ({})
  } as unknown as FirebaseUser;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [newCitizenIdCelebration, setNewCitizenIdCelebration] = useState<string | null>(null);
  const activeRoleLockRef = useRef<'citizen' | 'admin' | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        if (!activeRoleLockRef.current) {
          setCurrentUser(null);
          setUserProfile(null);
        }
        setLoading(false);
        return;
      }

      const emailLower = (user.email || '').trim().toLowerCase();

      // If an active citizen or admin session was already established via explicit login, keep it
      if (activeRoleLockRef.current === 'admin') {
        if (emailLower !== AUTHORIZED_OWNER_EMAIL) {
          await fbSignOut(auth).catch(() => {});
          activeRoleLockRef.current = null;
          setCurrentUser(null);
          setUserProfile(null);
        }
        setLoading(false);
        return;
      }

      // Do not automatically elevate the owner email without going through Owner Login
      if (emailLower === AUTHORIZED_OWNER_EMAIL && !activeRoleLockRef.current) {
        setLoading(false);
        return;
      }

      // Restore or load citizen profile from Firebase Auth session
      try {
        const existing = await fetchUserProfile(user.uid);
        const citizenProfile: UserProfile = {
          uid: user.uid,
          citizenId: existing?.citizenId || (emailLower === AUTHORIZED_CITIZEN_EMAIL ? 'YASH0928' : generateCitizenId()),
          name: existing?.name || user.displayName || (emailLower === AUTHORIZED_CITIZEN_EMAIL ? 'Yash Dhoke' : emailLower.split('@')[0]),
          email: emailLower,
          role: 'citizen',
          createdAt: existing?.createdAt || new Date().toISOString(),
          trustScore: existing?.trustScore ?? 92,
          ...(user.photoURL ? { avatarUrl: user.photoURL } : {})
        };
        activeRoleLockRef.current = 'citizen';
        setUserProfile(citizenProfile);
        setCurrentUser(user);
      } catch {
        // Fallback citizen profile
      }

      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  // Verify backend session token periodically or when accessing admin routes
  useEffect(() => {
    if (!sessionToken) return;
    fetch('/api/verify-session', {
      headers: { Authorization: `Bearer ${sessionToken}` }
    })
      .then((res) => {
        if (!res.ok) {
          activeRoleLockRef.current = null;
          setSessionToken(null);
          setUserProfile(null);
          setCurrentUser(null);
        }
      })
      .catch(() => {});
  }, [sessionToken]);

  const refreshProfile = async () => {
    if (currentUser) {
      const existing = await fetchUserProfile(currentUser.uid);
      if (existing && activeRoleLockRef.current === 'citizen') {
        setUserProfile({ ...existing, role: 'citizen' });
      }
    }
  };

  // 1. Citizen Sign In (Verifies credentials via Firebase Authentication + Backend Citizen Auth)
  const signInWithEmail = async (email: string, pass: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !pass) {
      throw new Error('Invalid email or password.');
    }

    // Do not allow Owner/Admin account to sign in as a citizen
    if (cleanEmail === AUTHORIZED_OWNER_EMAIL) {
      throw new Error('Invalid email or password.');
    }

    let fbError: any = null;

    // Step 1: Attempt Firebase Authentication with Email/Password
    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, pass);
      const user = cred.user;
      const existing = await fetchUserProfile(user.uid);

      const citizenProfile: UserProfile = {
        uid: user.uid,
        citizenId: existing?.citizenId || (cleanEmail === AUTHORIZED_CITIZEN_EMAIL ? 'YASH0928' : generateCitizenId()),
        name: existing?.name || user.displayName || (cleanEmail === AUTHORIZED_CITIZEN_EMAIL ? 'Yash Dhoke' : cleanEmail.split('@')[0]),
        email: cleanEmail,
        role: 'citizen',
        createdAt: existing?.createdAt || new Date().toISOString(),
        trustScore: existing?.trustScore ?? 92,
        ...(user.photoURL ? { avatarUrl: user.photoURL } : {})
      };

      activeRoleLockRef.current = 'citizen';
      setUserProfile(citizenProfile);
      setCurrentUser(user);
      setDoc(doc(db, 'users', user.uid), sanitizeForFirestore(citizenProfile), { merge: true }).catch(() => {});

      // Sync with backend citizen session
      fetch('/api/citizen-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          password: pass,
          name: citizenProfile.name,
          uid: citizenProfile.uid,
          citizenId: citizenProfile.citizenId,
          firebaseVerified: true
        })
      })
        .then((r) => r.json())
        .then((d) => {
          if (d?.token) setSessionToken(d.token);
        })
        .catch(() => {});

      return;
    } catch (err: any) {
      fbError = err;
    }

    // Step 2: Check backend citizen registry (handles demo citizen yashdhoke85@gmail.com and registered citizens even if Firebase Email/Password provider returns operation-not-allowed)
    if (fbError?.code === 'auth/invalid-email') {
      throw new Error('Invalid email or password.');
    }

    const res = await fetch('/api/citizen-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password: pass })
    });
    const data = await res.json();

    if (res.ok && data.success && data.user) {
      const citizenProfile: UserProfile = {
        uid: data.user.uid || (cleanEmail === AUTHORIZED_CITIZEN_EMAIL ? 'citizen-yashdhoke85' : `citizen-${Date.now()}`),
        citizenId: data.user.citizenId || (cleanEmail === AUTHORIZED_CITIZEN_EMAIL ? 'YASH0928' : generateCitizenId()),
        name: data.user.name || (cleanEmail === AUTHORIZED_CITIZEN_EMAIL ? 'Yash Dhoke' : cleanEmail.split('@')[0]),
        email: cleanEmail,
        role: 'citizen',
        createdAt: new Date().toISOString(),
        trustScore: data.user.trustScore || 92
      };

      activeRoleLockRef.current = 'citizen';
      setSessionToken(data.token || null);
      setUserProfile(citizenProfile);
      setCurrentUser(createSessionFirebaseUser(citizenProfile));
      setDoc(doc(db, 'users', citizenProfile.uid), sanitizeForFirestore(citizenProfile), { merge: true }).catch(() => {});

      // Provision account into Firebase Auth in the background if Firebase Email/Password is enabled
      createUserWithEmailAndPassword(auth, cleanEmail, pass)
        .then((cred) => {
          const fbProfile = { ...citizenProfile, uid: cred.user.uid };
          setUserProfile(fbProfile);
          setCurrentUser(cred.user);
          setDoc(doc(db, 'users', cred.user.uid), sanitizeForFirestore(fbProfile), { merge: true }).catch(() => {});
        })
        .catch(() => {});

      return;
    }

    // Determine whether the account does not exist or the password was wrong
    if (fbError?.code === 'auth/wrong-password' || data?.code === 'auth/wrong-password' || res.status === 401) {
      throw new Error('Invalid email or password.');
    }

    if (data?.code === 'auth/user-not-found' || res.status === 404 || fbError?.code === 'auth/user-not-found') {
      // Double-check Firestore users collection to see if an account with this email exists
      try {
        const usersSnap = await getDocs(query(collection(db, 'users'), where('email', '==', cleanEmail)));
        if (!usersSnap.empty) {
          throw new Error('Invalid email or password.');
        }
      } catch (e: any) {
        if (e?.message === 'Invalid email or password.') {
          throw e;
        }
      }
      throw new Error('Account not found. Please register first.');
    }

    throw new Error('Invalid email or password.');
  };

  // Citizen Registration using Email and Password
  const signUpWithEmail = async (email: string, pass: string, name: string): Promise<string> => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();

    if (!cleanEmail || !pass || pass.length < 6) {
      throw new Error('Invalid email or password.');
    }

    if (cleanEmail === AUTHORIZED_OWNER_EMAIL) {
      throw new Error('Invalid email or password.');
    }

    let fbUser: FirebaseUser | null = null;

    // Step 1: Attempt to create user in Firebase Authentication
    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, pass);
      fbUser = cred.user;
    } catch (fbErr: any) {
      if (fbErr?.code === 'auth/email-already-in-use') {
        // If registering the demo account and it already exists in Firebase, try signing in with those credentials
        if (cleanEmail === AUTHORIZED_CITIZEN_EMAIL) {
          try {
            const signInCred = await signInWithEmailAndPassword(auth, cleanEmail, pass);
            fbUser = signInCred.user;
          } catch {
            throw new Error('An account with this email already exists. Please sign in.');
          }
        } else {
          throw new Error('An account with this email already exists. Please sign in.');
        }
      } else if (fbErr?.code === 'auth/invalid-email' || fbErr?.code === 'auth/weak-password') {
        throw new Error('Invalid email or password.');
      }
      // If auth/operation-not-allowed in Firebase console, proceed seamlessly with backend citizen registration
    }

    // Step 2: Register citizen account in backend registry
    const res = await fetch('/api/citizen-register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: cleanEmail,
        password: pass,
        name: cleanName,
        uid: fbUser?.uid,
        firebaseVerified: !!fbUser
      })
    });
    const data = await res.json();

    if (!res.ok || !data.success || !data.user) {
      throw new Error(data.error || 'Invalid email or password.');
    }

    const citizenProfile: UserProfile = {
      uid: fbUser?.uid || data.user.uid,
      citizenId: data.user.citizenId || (cleanEmail === AUTHORIZED_CITIZEN_EMAIL ? 'YASH0928' : generateCitizenId()),
      name: cleanName || data.user.name,
      email: cleanEmail,
      role: 'citizen',
      createdAt: new Date().toISOString(),
      trustScore: data.user.trustScore || 92
    };

    activeRoleLockRef.current = 'citizen';
    setSessionToken(data.token || null);
    setUserProfile(citizenProfile);
    setCurrentUser(fbUser || createSessionFirebaseUser(citizenProfile));
    setDoc(doc(db, 'users', citizenProfile.uid), sanitizeForFirestore(citizenProfile), { merge: true }).catch(() => {});
    setNewCitizenIdCelebration(citizenProfile.citizenId);

    return citizenProfile.citizenId;
  };

  // Citizen Google Sign-In (Optional login method for citizens; never grants Owner/Admin access)
  const signInWithGoogle = async () => {
    const userCredential = await signInWithPopup(auth, googleProvider);
    const user = userCredential.user;
    const emailLower = (user.email || '').trim().toLowerCase();

    if (!emailLower || emailLower === AUTHORIZED_OWNER_EMAIL) {
      await fbSignOut(auth).catch(() => {});
      activeRoleLockRef.current = null;
      setSessionToken(null);
      setUserProfile(null);
      setCurrentUser(null);
      throw new Error('Invalid email or password.');
    }

    const res = await fetch('/api/citizen-google-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: emailLower,
        name: user.displayName,
        uid: user.uid
      })
    });
    const data = await res.json();

    if (!res.ok || !data.success) {
      await fbSignOut(auth).catch(() => {});
      activeRoleLockRef.current = null;
      setSessionToken(null);
      setUserProfile(null);
      setCurrentUser(null);
      throw new Error('Invalid email or password.');
    }

    const existing = await fetchUserProfile(user.uid);
    const citizenProfile: UserProfile = {
      uid: user.uid,
      citizenId: existing?.citizenId || data.user?.citizenId || (emailLower === AUTHORIZED_CITIZEN_EMAIL ? 'YASH0928' : generateCitizenId()),
      name: existing?.name || user.displayName || data.user?.name || 'Verified Citizen',
      email: emailLower,
      role: 'citizen',
      createdAt: existing?.createdAt || new Date().toISOString(),
      trustScore: existing?.trustScore ?? 92,
      ...(user.photoURL ? { avatarUrl: user.photoURL } : {})
    };

    activeRoleLockRef.current = 'citizen';
    setSessionToken(data.token || null);
    setUserProfile(citizenProfile);
    setCurrentUser(user);
    setDoc(doc(db, 'users', user.uid), sanitizeForFirestore(citizenProfile), { merge: true }).catch(() => {});
  };

  // 2. Owner / Admin Login (Accepts ONLY mkwebsitedeveloper@gmail.com and password verified on backend)
  const signInOwnerWithEmail = async (email: string, pass: string) => {
    const cleanEmail = email.trim().toLowerCase();

    const res = await fetch('/api/owner-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password: pass })
    });
    const data = await res.json();

    if (!res.ok || !data.success || !data.user || cleanEmail !== AUTHORIZED_OWNER_EMAIL) {
      throw new Error('Access Denied! Unauthorized Owner Account.');
    }

    const ownerProfile: UserProfile = {
      uid: data.user.uid || 'owner-mkwebsitedeveloper-gmail-com',
      citizenId: data.user.citizenId || 'OWNER-01',
      name: data.user.name || 'Municipal System Owner',
      email: AUTHORIZED_OWNER_EMAIL,
      role: 'admin',
      department: data.user.department || 'Public Works & Municipal Oversight',
      createdAt: new Date().toISOString()
    };

    activeRoleLockRef.current = 'admin';
    setSessionToken(data.token || null);
    setUserProfile(ownerProfile);
    setCurrentUser(createSessionFirebaseUser(ownerProfile));

    // Attempt optional background Firebase sign-in and profile sync without delaying login
    signInWithEmailAndPassword(auth, cleanEmail, pass)
      .then((cred) => {
        const fbOwnerProfile = { ...ownerProfile, uid: cred.user.uid };
        setUserProfile(fbOwnerProfile);
        setCurrentUser(cred.user);
        setDoc(doc(db, 'users', cred.user.uid), sanitizeForFirestore(fbOwnerProfile), { merge: true }).catch(() => {});
      })
      .catch(() => {});
  };

  const signInAdminWithEmail = signInOwnerWithEmail;

  // Owner / Admin Google Sign-In (strictly verifies authenticated Google email is mkwebsitedeveloper@gmail.com)
  const signInAdminWithGoogle = async () => {
    const userCredential = await signInWithPopup(auth, googleProvider);
    const user = userCredential.user;
    const emailLower = (user.email || '').trim().toLowerCase();

    const res = await fetch('/api/owner-google-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailLower })
    });
    const data = await res.json();

    if (!res.ok || !data.success || emailLower !== AUTHORIZED_OWNER_EMAIL) {
      await fbSignOut(auth).catch(() => {});
      activeRoleLockRef.current = null;
      setSessionToken(null);
      setUserProfile(null);
      setCurrentUser(null);
      throw new Error('Access Denied! Unauthorized Owner Account.');
    }

    const adminProfile: UserProfile = {
      uid: user.uid,
      citizenId: 'OWNER-01',
      name: user.displayName || 'Municipal System Owner',
      email: AUTHORIZED_OWNER_EMAIL,
      role: 'admin',
      department: 'Public Works & Municipal Oversight',
      createdAt: new Date().toISOString(),
      ...(user.photoURL ? { avatarUrl: user.photoURL } : {})
    };

    activeRoleLockRef.current = 'admin';
    setSessionToken(data.token || null);
    setUserProfile(adminProfile);
    setCurrentUser(user);
    setDoc(doc(db, 'users', user.uid), sanitizeForFirestore(adminProfile), { merge: true }).catch(() => {});
  };

  // Prevent unauthorized demo admin elevation bypass
  const signInAsDemoAdmin = async () => {
    throw new Error('Access Denied! Unauthorized Owner Account.');
  };

  const logout = async () => {
    activeRoleLockRef.current = null;
    setSessionToken(null);
    setUserProfile(null);
    setCurrentUser(null);
    await fbSignOut(auth).catch(() => {});
  };

  const dismissCitizenIdCelebration = () => {
    setNewCitizenIdCelebration(null);
  };

  // Strict RBAC check: Admin requires role === 'admin' AND exact authorized owner email
  const isAdmin =
    userProfile?.role === 'admin' &&
    userProfile?.email?.toLowerCase() === AUTHORIZED_OWNER_EMAIL &&
    activeRoleLockRef.current === 'admin';
  const isCitizen =
    userProfile?.role === 'citizen' &&
    activeRoleLockRef.current === 'citizen';

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        userProfile,
        isAdmin,
        isCitizen,
        loading,
        newCitizenIdCelebration,
        dismissCitizenIdCelebration,
        signInWithEmail,
        signUpWithEmail,
        signInWithGoogle,
        signInOwnerWithEmail,
        signInAdminWithEmail,
        signInAdminWithGoogle,
        signInAsDemoAdmin,
        logout,
        refreshProfile
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

