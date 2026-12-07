import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import {
  Shield,
  PlusCircle,
  MapPin,
  BarChart3,
  Lock,
  User,
  LogOut,
  Building,
  Layers,
  Phone,
  Menu,
  X
} from 'lucide-react';

interface NavbarProps {
  activeTab: 'feed' | 'map' | 'citizen-dash' | 'admin-dash' | 'analytics';
  setActiveTab: (tab: 'feed' | 'map' | 'citizen-dash' | 'admin-dash' | 'analytics') => void;
  onOpenCitizenAuth: (mode?: 'signin' | 'signup') => void;
  onOpenAdminAuth: () => void;
  onOpenReportModal: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  onOpenCitizenAuth,
  onOpenAdminAuth,
  onOpenReportModal
}) => {
  const { currentUser, userProfile, isAdmin, logout } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const handleNavClick = (tab: 'feed' | 'map' | 'citizen-dash' | 'admin-dash' | 'analytics') => {
    setActiveTab(tab);
    setIsMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 w-full bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-xs">
      <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-3">
          
          {/* Logo & Brand (Always Visible) */}
          <div className="flex items-center min-w-0">
            <button
              onClick={() => handleNavClick('feed')}
              className="flex items-center gap-2.5 text-left group min-w-0 cursor-pointer"
            >
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 via-indigo-600 to-sky-500 flex items-center justify-center text-white shadow-md shadow-blue-500/20 group-hover:scale-105 transition-transform shrink-0">
                <Shield className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-extrabold text-base sm:text-lg text-slate-900 tracking-tight truncate">
                    {t('app.title')}
                  </span>
                  <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded-md bg-blue-100 text-blue-700 font-mono shrink-0">
                    AI
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 font-medium hidden lg:block truncate">
                  {t('app.subtitle')}
                </p>
              </div>
            </button>
          </div>

          {/* Below 1024px: Round Call Icon + Hamburger Menu Only */}
          <div className="flex lg:hidden items-center gap-2.5 shrink-0">
            <a
              href="tel:18002330000"
              aria-label="Call Municipal Helpline"
              title="Municipal Helpline"
              className="w-11 h-11 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-600 border border-blue-200 flex items-center justify-center transition-colors shadow-xs shrink-0"
            >
              <Phone size={18} />
            </a>

            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              aria-label="Toggle Menu"
              aria-expanded={isMobileMenuOpen}
              className="w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              {isMobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>

          {/* Laptop/Desktop (>= 1024px) Center Navigation Links */}
          <nav className="hidden lg:flex items-center gap-1 bg-slate-100/80 p-1 rounded-xl border border-slate-200/60">
            <button
              onClick={() => setActiveTab('feed')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'feed'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <Layers size={14} />
              <span>{t('nav.publicFeed')}</span>
            </button>

            <button
              onClick={() => setActiveTab('map')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'map'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <MapPin size={14} />
              <span>{t('nav.liveMap')}</span>
            </button>

            {currentUser && (
              <button
                onClick={() => setActiveTab('citizen-dash')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  activeTab === 'citizen-dash'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
                }`}
              >
                <User size={14} />
                <span>{t('nav.myComplaints')}</span>
              </button>
            )}

            {isAdmin && (
              <button
                onClick={() => setActiveTab('admin-dash')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                  activeTab === 'admin-dash'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'text-red-700 hover:bg-red-50'
                }`}
              >
                <Building size={14} />
                <span>{t('nav.adminConsole')}</span>
              </button>
            )}

            <button
              onClick={() => setActiveTab('analytics')}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                activeTab === 'analytics'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <BarChart3 size={14} />
              <span>{t('nav.analytics')}</span>
            </button>
          </nav>

          {/* Laptop/Desktop (>= 1024px) Right Action & Authentication Area */}
          <div className="hidden lg:flex items-center gap-2.5 shrink-0">
            
            {/* Language Selector: English | हिंदी */}
            <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-xs font-semibold">
              <button
                onClick={() => setLanguage('en')}
                className={`px-2.5 py-1 rounded-lg transition-all text-[11px] cursor-pointer ${
                  language === 'en'
                    ? 'bg-white text-blue-700 font-bold shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                English
              </button>
              <span className="text-slate-300 text-[10px] select-none">|</span>
              <button
                onClick={() => setLanguage('hi')}
                className={`px-2.5 py-1 rounded-lg transition-all text-[11px] cursor-pointer ${
                  language === 'hi'
                    ? 'bg-blue-600 text-white font-bold shadow-xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                हिंदी
              </button>
            </div>

            {/* Report a Problem Button */}
            <button
              onClick={() => {
                if (!currentUser) {
                  onOpenCitizenAuth('signin');
                } else {
                  onOpenReportModal();
                }
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm hover:shadow transition-all cursor-pointer whitespace-nowrap"
            >
              <PlusCircle size={15} />
              <span>{t('nav.reportProblem')}</span>
            </button>

            {/* If NOT logged in: Two distinct entry points */}
            {!currentUser ? (
              <div className="flex items-center gap-2">
                {/* 1. Citizen Login (Primary) */}
                <button
                  onClick={() => onOpenCitizenAuth('signin')}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-all shadow-xs cursor-pointer whitespace-nowrap"
                >
                  {t('nav.userLogin')}
                </button>

                {/* 2. Owner/Admin Login (Separate / Outlined / Restricted) */}
                <button
                  onClick={onOpenAdminAuth}
                  title="Restricted access for municipal administrators and owner"
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 hover:border-slate-800 hover:bg-slate-50 text-slate-700 text-[11px] font-medium transition-all cursor-pointer whitespace-nowrap"
                >
                  <Lock size={12} className="text-slate-500" />
                  <span>{t('nav.ownerLogin')}</span>
                </button>
              </div>
            ) : (
              /* If Logged In: Profile & Role information */
              <div className="flex items-center gap-2">
                {userProfile?.citizenId && (
                  <div
                    onClick={() => setActiveTab('citizen-dash')}
                    className="cursor-pointer flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-50 border border-blue-200/80 text-blue-900"
                  >
                    <span className="text-[10px] uppercase font-bold text-blue-600">ID:</span>
                    <span className="font-mono text-xs font-bold tracking-wider text-blue-950">
                      {userProfile.citizenId}
                    </span>
                  </div>
                )}

                {isAdmin && (
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-red-100 text-red-800 border border-red-200">
                    <Shield size={12} />
                    <span>{t('nav.admin')}</span>
                  </span>
                )}

                {/* Account Actions / Logout */}
                <div className="flex items-center gap-1">
                  <span className="text-xs font-semibold text-slate-700 max-w-32 truncate">
                    {userProfile?.name || currentUser.displayName || 'Citizen'}
                  </span>
                  <button
                    onClick={logout}
                    title={t('nav.signOut')}
                    className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-xl transition-colors cursor-pointer"
                  >
                    <LogOut size={16} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Hamburger Panel Below 1024px */}
        {isMobileMenuOpen && (
          <div className="lg:hidden py-4 border-t border-slate-200 space-y-4 animate-fade-in">
            {/* Navigation Links */}
            <nav className="flex flex-col gap-1.5">
              <button
                onClick={() => handleNavClick('feed')}
                className={`w-full min-h-[44px] flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-semibold rounded-xl transition-all cursor-pointer ${
                  activeTab === 'feed'
                    ? 'bg-blue-50 text-blue-700 border border-blue-200/80'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Layers size={16} />
                <span>{t('nav.publicFeed')}</span>
              </button>

              <button
                onClick={() => handleNavClick('map')}
                className={`w-full min-h-[44px] flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-semibold rounded-xl transition-all cursor-pointer ${
                  activeTab === 'map'
                    ? 'bg-blue-50 text-blue-700 border border-blue-200/80'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <MapPin size={16} />
                <span>{t('nav.liveMap')}</span>
              </button>

              {currentUser && (
                <button
                  onClick={() => handleNavClick('citizen-dash')}
                  className={`w-full min-h-[44px] flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-semibold rounded-xl transition-all cursor-pointer ${
                    activeTab === 'citizen-dash'
                      ? 'bg-blue-50 text-blue-700 border border-blue-200/80'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <User size={16} />
                  <span>{t('nav.myComplaints')}</span>
                </button>
              )}

              {isAdmin && (
                <button
                  onClick={() => handleNavClick('admin-dash')}
                  className={`w-full min-h-[44px] flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-bold rounded-xl transition-all cursor-pointer ${
                    activeTab === 'admin-dash'
                      ? 'bg-red-600 text-white'
                      : 'text-red-700 bg-red-50 hover:bg-red-100'
                  }`}
                >
                  <Building size={16} />
                  <span>{t('nav.adminConsole')}</span>
                </button>
              )}

              <button
                onClick={() => handleNavClick('analytics')}
                className={`w-full min-h-[44px] flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-semibold rounded-xl transition-all cursor-pointer ${
                  activeTab === 'analytics'
                    ? 'bg-blue-50 text-blue-700 border border-blue-200/80'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <BarChart3 size={16} />
                <span>{t('nav.analytics')}</span>
              </button>
            </nav>

            {/* Language Selector in Hamburger Panel */}
            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-500">
                {language === 'hi' ? 'भाषा चुनें' : 'Language'}
              </span>
              <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-semibold">
                <button
                  onClick={() => setLanguage('en')}
                  className={`px-3 py-1.5 rounded-lg transition-all text-xs cursor-pointer ${
                    language === 'en'
                      ? 'bg-white text-blue-700 font-bold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  English
                </button>
                <span className="text-slate-300 text-xs px-1 select-none">|</span>
                <button
                  onClick={() => setLanguage('hi')}
                  className={`px-3 py-1.5 rounded-lg transition-all text-xs cursor-pointer ${
                    language === 'hi'
                      ? 'bg-blue-600 text-white font-bold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  हिंदी
                </button>
              </div>
            </div>

            {/* Action & Auth Buttons in Hamburger Panel */}
            <div className="pt-2 border-t border-slate-100 flex flex-col gap-2.5">
              <button
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  if (!currentUser) {
                    onOpenCitizenAuth('signin');
                  } else {
                    onOpenReportModal();
                  }
                }}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
              >
                <PlusCircle size={16} />
                <span>{t('nav.reportProblem')}</span>
              </button>

              {!currentUser ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      onOpenCitizenAuth('signin');
                    }}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-all shadow-xs cursor-pointer flex items-center justify-center"
                  >
                    {t('nav.userLogin')}
                  </button>

                  <button
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      onOpenAdminAuth();
                    }}
                    className="w-full min-h-[44px] flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 hover:border-slate-800 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-all cursor-pointer"
                  >
                    <Lock size={14} className="text-slate-500" />
                    <span>{t('nav.ownerLogin')}</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {userProfile?.name || currentUser.displayName || 'Citizen'}
                    </div>
                    {userProfile?.citizenId && (
                      <div className="text-[11px] font-mono text-blue-700 font-semibold">
                        ID: #{userProfile.citizenId}
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      logout();
                    }}
                    className="min-h-[40px] px-3 py-2 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  >
                    <LogOut size={15} />
                    <span>{t('nav.signOut')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
};
