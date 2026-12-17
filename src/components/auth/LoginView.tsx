import React, { useState } from 'react';
import { useStock } from '../../context/StockContext';
import { getFirebaseEnvironmentInfo, isAiStudioPreviewEnvironment } from '../../firebase';
import { getCompanyDisplayName } from '../../utils/companyDisplay';
import {
  Lock,
  Mail,
  KeyRound,
  User,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  LogIn,
  Eye,
  EyeOff,
  Cloud,
  CheckCircle2,
  Copy,
  ExternalLink,
} from 'lucide-react';
import { UserProfile, UserRole } from '../../types';

interface LoginViewProps {
  onSuccess: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ onSuccess }) => {
  const {
    users,
    companyInfo,
    firebaseUser,
    authenticateOperator,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    logout,
    warehouses,
  } = useStock();

  const isPreviewDemo = isAiStudioPreviewEnvironment();
  const [activeTab, setActiveTab] = useState<'operators' | 'email'>('operators');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isRegisterMode, setIsRegisterMode] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const firebaseEnvInfo = getFirebaseEnvironmentInfo();
  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isUnauthorizedDomainError = Boolean(
    errorMessage &&
      (errorMessage.includes('auth/unauthorized-domain') || errorMessage.includes('Domaine non autorisé'))
  );

  // Operator PIN verification state
  const [selectedOperator, setSelectedOperator] = useState<UserProfile | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [rememberDevice, setRememberDevice] = useState(false);

  const companyName = getCompanyDisplayName(companyInfo, 'login', 'WKRLI');

  const requiresCloudAuth = !isPreviewDemo && !firebaseUser;

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (requiresCloudAuth) {
      setErrorMessage(
        'Connectez d’abord votre compte Google Cloud ci-dessus avant d’ouvrir une session opérateur.'
      );
      return;
    }
    if (!emailInput || !passwordInput) {
      setErrorMessage('Veuillez renseigner votre adresse email et votre code PIN / mot de passe.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      if (isRegisterMode) {
        await registerWithEmail(
          nameInput || emailInput.split('@')[0],
          emailInput,
          passwordInput,
          'MAGASINIER',
          rememberDevice
        );
      } else {
        await loginWithEmail(emailInput, passwordInput, rememberDevice);
      }
      onSuccess();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Identifiants incorrects.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleCloudSignIn = async () => {
    setIsGoogleLoading(true);
    setErrorMessage(null);
    try {
      await loginWithGoogle();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Impossible d’ouvrir la connexion Google.');
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const handleOperatorPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOperator) return;
    if (requiresCloudAuth) {
      setErrorMessage(
        'Connectez d’abord votre compte Google Cloud ci-dessus avant d’ouvrir une session opérateur.'
      );
      return;
    }
    setErrorMessage(null);
    setIsLoading(true);

    try {
      const res = await authenticateOperator(selectedOperator.id, pinInput, rememberDevice);
      if (!res.success) {
        setErrorMessage(res.error || 'Code PIN invalide.');
        setPinInput('');
        return;
      }

      setPinInput('');
      onSuccess();
    } finally {
      setIsLoading(false);
    }
  };

  const getRoleBadge = (role: UserRole) => {
    switch (role) {
      case 'ADMIN':
        return 'bg-[#1B1B1B] text-white border-[#1B1B1B]';
      case 'RESPONSABLE':
        return 'bg-[#FFF9DF] text-[#7A5C00] border-[#E5C130]';
      case 'MAGASINIER':
        return 'bg-[#F8F7F4] text-[#1B1B1B]/70 border-[#E5E5E5]';
    }
  };

  const activeUsers = users.filter((u) => u.isActive !== false);

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#1B1B1B] flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="w-full max-w-md space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          {companyInfo?.logoUrl ? (
            <div className="inline-flex items-center justify-center p-2 bg-white border border-[#E5E5E5] rounded-lg mb-1">
              <img
                src={companyInfo.logoUrl}
                alt={companyName}
                className="w-12 h-12 object-contain"
              />
            </div>
          ) : (
            <div className="inline-flex items-center justify-center w-12 h-12 bg-[#FFCD11] text-[#111111] font-display font-extrabold text-xl rounded-lg mb-1">
              {companyName.charAt(0).toUpperCase()}
            </div>
          )}
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-[-0.04em] text-[#1B1B1B]">
            {companyName}
          </h1>
          <p className="text-xs text-[#1B1B1B]/60">
            {companyInfo?.slogan || 'Gestion commerciale, stocks et facturation multi-dépôts'}
          </p>
        </div>

        {/* Main Card */}
        <div className="bg-white border border-[#E5E5E5] rounded-lg p-6 sm:p-7 space-y-6 shadow-xs">
          {/* Deployed Cloud Auth Gate (Firebase Auth Google Sign-In) */}
          {!isPreviewDemo && (
            <div className="p-3.5 rounded-md border border-[#E5E5E5] bg-[#F8F7F4] space-y-2.5">
              {firebaseUser ? (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-[#1B1B1B] font-medium truncate">
                      Cloud actif : <span className="font-semibold">{firebaseUser.email}</span>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => logout()}
                    className="text-[11px] font-semibold text-[#595959] hover:text-[#111111] underline shrink-0 cursor-pointer"
                  >
                    Déconnecter
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <Cloud className="w-4 h-4 text-[#7A5C00] shrink-0 mt-0.5" />
                    <div className="text-xs leading-snug">
                      <p className="font-bold text-[#1B1B1B]">
                        Authentification Cloud sécurisée (1 fois par poste)
                      </p>
                      <p className="text-[11px] text-[#1B1B1B]/65 mt-0.5">
                        Connectez votre compte Google pour synchroniser en temps réel avec la base Cloud protégée, puis ouvrez votre session opérateur par code PIN.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isGoogleLoading}
                    onClick={handleGoogleCloudSignIn}
                    className="w-full py-2.5 px-4 bg-[#111111] hover:bg-[#262626] text-white font-semibold text-xs rounded transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    <Cloud className="w-3.5 h-3.5 text-[#FFCD11]" />
                    <span>
                      {isGoogleLoading ? 'Connexion Google en cours…' : 'Se connecter au Cloud avec Google'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Method Tabs — hidden until Google Cloud Sign-In is active on deployed hosts */}
          {requiresCloudAuth ? (
            <div className="p-4 rounded-md border border-amber-200 bg-amber-50/70 text-xs text-amber-950 space-y-1.5">
              <p className="font-bold flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>Étape 1 requise : Connexion Cloud Google</span>
              </p>
              <p className="text-[11px] text-amber-900/80 leading-relaxed">
                Pour garantir l’enregistrement Cloud de vos ventes et mouvements de stock sans erreur de permissions, connectez d’abord un compte Google autorisé WKRLI via le bouton ci-dessus.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 bg-[#F8F7F4] p-1 rounded-md border border-[#E5E5E5] text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('operators');
                  setErrorMessage(null);
                }}
                className={`py-2 px-3 rounded transition-all flex items-center justify-center gap-2 cursor-pointer ${
                  activeTab === 'operators'
                    ? 'bg-[#FFCD11] text-[#111111] shadow-xs'
                    : 'text-[#1B1B1B]/60 hover:text-[#1B1B1B]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Code PIN</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('email');
                  setErrorMessage(null);
                  setSelectedOperator(null);
                }}
                className={`py-2 px-3 rounded transition-all flex items-center justify-center gap-2 cursor-pointer ${
                  activeTab === 'email'
                    ? 'bg-[#FFCD11] text-[#111111] shadow-xs'
                    : 'text-[#1B1B1B]/60 hover:text-[#1B1B1B]'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Email & Code</span>
              </button>
            </div>
          )}

          {/* TAB 1: OPERATORS WITH PIN CODE PROTECTION */}
          {!requiresCloudAuth && activeTab === 'operators' && (
            <div className="space-y-4">
              {!selectedOperator ? (
                <>
                  <p className="text-xs text-[#1B1B1B]/60 font-medium">
                    Sélectionnez votre profil utilisateur :
                  </p>

                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {activeUsers.map((u) => {
                      const assignedWh = warehouses.find((w) => w.id === u.assignedWarehouseId);

                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setSelectedOperator(u);
                            setPinInput('');
                            setErrorMessage(null);
                          }}
                          className="w-full p-3 bg-[#F9FAFB] hover:bg-[#FFF9DF] border border-[#E5E5E5] hover:border-[#FFCD11] rounded-md transition-all text-left flex items-center justify-between group cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded bg-white text-[#7A5C00] font-bold flex items-center justify-center border border-[#E5E5E5] group-hover:border-[#FFCD11] shrink-0">
                              {u.name.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-[#1B1B1B] group-hover:text-[#7A5C00] transition-colors truncate">
                                {u.name}
                              </div>
                              <div className="text-[11px] text-[#1B1B1B]/60 truncate">
                                {u.role === 'MAGASINIER' && assignedWh
                                  ? `Magasin : ${assignedWh.name}`
                                  : u.email}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${getRoleBadge(
                                u.role
                              )}`}
                            >
                              {u.role}
                            </span>
                            <ArrowRight className="w-4 h-4 text-[#1B1B1B]/40 group-hover:text-[#7A5C00] transition-colors" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <form onSubmit={handleOperatorPinSubmit} className="space-y-4">
                  <div className="flex items-center justify-between p-3 bg-[#F8F7F4] border border-[#E5E5E5] rounded-md">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded bg-[#FFCD11] text-[#111111] font-bold flex items-center justify-center shrink-0">
                        {selectedOperator.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold text-[#1B1B1B] truncate">
                          {selectedOperator.name}
                        </div>
                        <div className="text-[11px] text-[#1B1B1B]/60 truncate">
                          {selectedOperator.email}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedOperator(null);
                        setPinInput('');
                        setErrorMessage(null);
                      }}
                      className="text-xs text-[#1B1B1B]/60 hover:text-[#1B1B1B] flex items-center gap-1 px-2 py-1 rounded hover:bg-white transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Changer</span>
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#1B1B1B]/60 mb-1.5">
                      Code PIN de sécurité
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#1B1B1B]/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={8}
                        autoFocus
                        required
                        placeholder="••••"
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value)}
                        className="w-full pl-10 pr-4 py-2.5 text-center tracking-[0.5em] font-mono text-base bg-[#F9FAFB] border border-[#E5E5E5] text-[#1B1B1B] rounded focus:outline-none focus:border-[#FFCD11]"
                      />
                    </div>
                    {isPreviewDemo && (!selectedOperator.pinCode || selectedOperator.pinCode === '0000') && (
                      <p className="text-[11px] text-[#1B1B1B]/50 mt-1.5 text-center">
                        Code PIN démo : <span className="font-mono font-bold text-[#1B1B1B]">0000</span>
                      </p>
                    )}
                  </div>

                  <label className="flex items-start gap-2.5 p-2.5 rounded-md bg-[#F8F7F4] border border-[#E5E5E5] cursor-pointer select-none hover:border-[#FFCD11] transition-colors">
                    <input
                      type="checkbox"
                      checked={rememberDevice}
                      onChange={(e) => setRememberDevice(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-[#CFCFCF] accent-[#111111] cursor-pointer shrink-0"
                    />
                    <span className="leading-tight">
                      <span className="block text-xs font-semibold text-[#1B1B1B]">
                        Rester connecté sur cet appareil
                      </span>
                      <span className="block text-[11px] text-[#1B1B1B]/55 mt-0.5">
                        Actif jusqu’à votre déconnexion. Laissez décoché sur un ordinateur partagé.
                      </span>
                    </span>
                  </label>

                  <button
                    type="submit"
                    className="w-full py-2.5 px-4 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-semibold text-xs sm:text-sm rounded transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>Ouvrir la session</span>
                  </button>
                </form>
              )}
            </div>
          )}

          {/* TAB 2: EMAIL & PIN AUTH */}
          {!requiresCloudAuth && activeTab === 'email' && (
            <form onSubmit={handleEmailSubmit} className="space-y-4">
              {isRegisterMode && (
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#1B1B1B]/60 mb-1.5">
                    Nom complet
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#1B1B1B]/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Nom et prénom"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      className="w-full pl-10 pr-4 py-2.5 text-xs sm:text-sm bg-[#F9FAFB] border border-[#E5E5E5] text-[#1B1B1B] rounded focus:outline-none focus:border-[#FFCD11]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#1B1B1B]/60 mb-1.5">
                  Adresse email professionnelle
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#1B1B1B]/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    placeholder="westjunior0805@gmail.com"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 text-xs sm:text-sm bg-[#F9FAFB] border border-[#E5E5E5] text-[#1B1B1B] rounded focus:outline-none focus:border-[#FFCD11]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#1B1B1B]/60 mb-1.5">
                  Code PIN / Mot de passe
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#1B1B1B]/40 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="••••"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    className="w-full pl-10 pr-10 py-2.5 text-xs sm:text-sm bg-[#F9FAFB] border border-[#E5E5E5] text-[#1B1B1B] rounded focus:outline-none focus:border-[#FFCD11]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#1B1B1B]/40 hover:text-[#1B1B1B] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-2.5 rounded-md bg-[#F8F7F4] border border-[#E5E5E5] cursor-pointer select-none hover:border-[#FFCD11] transition-colors">
                <input
                  type="checkbox"
                  checked={rememberDevice}
                  onChange={(e) => setRememberDevice(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-[#CFCFCF] accent-[#111111] cursor-pointer shrink-0"
                />
                <span className="leading-tight">
                  <span className="block text-xs font-semibold text-[#1B1B1B]">
                    Rester connecté sur cet appareil
                  </span>
                  <span className="block text-[11px] text-[#1B1B1B]/55 mt-0.5">
                    Actif jusqu’à votre déconnexion. Laissez décoché sur un ordinateur partagé.
                  </span>
                </span>
              </label>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-2.5 px-4 bg-[#FFCD11] hover:bg-[#E5B700] text-[#111111] font-semibold text-xs sm:text-sm rounded transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>
                  {isLoading
                    ? 'Vérification...'
                    : isRegisterMode
                    ? 'Créer le profil'
                    : 'Se connecter'}
                </span>
              </button>

              {isPreviewDemo && (
                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRegisterMode(!isRegisterMode);
                      setErrorMessage(null);
                    }}
                    className="text-xs text-[#1B1B1B]/60 hover:text-[#7A5C00] transition-colors font-medium cursor-pointer"
                  >
                    {isRegisterMode
                      ? 'Vous avez déjà un profil ? Se connecter'
                      : 'Créer un nouveau profil utilisateur (Mode Démo)'}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* Error Message if any */}
          {errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{errorMessage}</span>
              </div>
              {isUnauthorizedDomainError && currentHostname && (
                <div className="pt-2 border-t border-rose-200 space-y-2">
                  <div className="flex items-center justify-between gap-2 bg-white border border-rose-200 rounded px-2.5 py-1.5">
                    <code className="text-[11px] font-mono text-[#111111] truncate">
                      {currentHostname}
                    </code>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(currentHostname);
                          setCopiedDomain(true);
                          setTimeout(() => setCopiedDomain(false), 2000);
                        } catch {
                          // Ignore clipboard errors
                        }
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#111111] hover:text-[#7A5C00] shrink-0 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copiedDomain ? 'Copié' : 'Copier'}</span>
                    </button>
                  </div>
                  <a
                    href={`https://console.firebase.google.com/project/${firebaseEnvInfo.projectId}/authentication/settings`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-rose-900 underline hover:text-rose-700"
                  >
                    <span>Ouvrir Domaines autorisés dans Firebase Console</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
