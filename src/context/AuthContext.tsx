import React, { createContext, useContext, useEffect, useState, useRef, ReactNode } from 'react';
import {
  User as FirebaseUser,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut
} from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db, googleProvider, sanitizeForFirestore } from '../lib/firebase';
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
        // Only clear state if not holding a verified backend session token
        if (!activeRoleLockRef.current) {
          setCurrentUser(null);
          setUserProfile(null);
        }
        setLoading(false);
        return;
      }

      const emailLower = (user.email || '').trim().toLowerCase();
      // Do not allow unauthorized Firebase sessions to bypass Citizen or Owner verification
      if (emailLower !== AUTHORIZED_CITIZEN_EMAIL && emailLower !== AUTHORIZED_OWNER_EMAIL) {
        if (!activeRoleLockRef.current) {
          await fbSignOut(auth).catch(() => {});
          setCurrentUser(null);
          setUserProfile(null);
        }
        setLoading(false);
        return;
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

  const refreshProfile = async () => {};

  // 1. Citizen Sign In (Only accepts yashdhoke85@gmail.com with authorized password verified on backend)
  const signInWithEmail = async (email: string, pass: string) => {
    const cleanEmail = email.trim().toLowerCase();

    const res = await fetch('/api/citizen-auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password: pass })
    });
    const data = await res.json();

    if (!res.ok || !data.success || !data.user) {
      throw new Error('Invalid citizen email or password.');
    }

    const citizenProfile: UserProfile = {
      uid: data.user.uid || 'citizen-yashdhoke85',
      citizenId: data.user.citizenId || 'YASH0928',
      name: data.user.name || 'Yash Dhoke',
      email: AUTHORIZED_CITIZEN_EMAIL,
      role: 'citizen',
      createdAt: new Date().toISOString(),
      trustScore: data.user.trustScore || 92
    };

    activeRoleLockRef.current = 'citizen';
    setSessionToken(data.token || null);
    setUserProfile(citizenProfile);
    setCurrentUser(createSessionFirebaseUser(citizenProfile));

    // Attempt optional background Firebase sign-in and profile sync without delaying login
    signInWithEmailAndPassword(auth, cleanEmail, pass)
      .then((cred) => {
        const fbProfile = { ...citizenProfile, uid: cred.user.uid };
        setUserProfile(fbProfile);
        setCurrentUser(cred.user);
        setDoc(doc(db, 'users', cred.user.uid), sanitizeForFirestore(fbProfile), { merge: true }).catch(() => {});
      })
      .catch(() => {});
  };

  // Citizen Registration restricted to authorized demo citizen credentials
  const signUpWithEmail = async (email: string, pass: string, _name: string): Promise<string> => {
    await signInWithEmail(email, pass);
    return 'YASH0928';
  };

  // Citizen Google Sign-In (verifies authenticated Google email is yashdhoke85@gmail.com)
  const signInWithGoogle = async () => {
    const userCredential = await signInWithPopup(auth, googleProvider);
    const user = userCredential.user;
    const emailLower = (user.email || '').trim().toLowerCase();

    const res = await fetch('/api/citizen-google-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailLower })
    });
    const data = await res.json();

    if (!res.ok || !data.success || emailLower !== AUTHORIZED_CITIZEN_EMAIL) {
      await fbSignOut(auth).catch(() => {});
      activeRoleLockRef.current = null;
      setSessionToken(null);
      setUserProfile(null);
      setCurrentUser(null);
      throw new Error('Invalid citizen email or password.');
    }

    const citizenProfile: UserProfile = {
      uid: user.uid,
      citizenId: 'YASH0928',
      name: user.displayName || 'Yash Dhoke',
      email: AUTHORIZED_CITIZEN_EMAIL,
      role: 'citizen',
      createdAt: new Date().toISOString(),
      trustScore: 92,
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
    userProfile?.email?.toLowerCase() === AUTHORIZED_CITIZEN_EMAIL;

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

