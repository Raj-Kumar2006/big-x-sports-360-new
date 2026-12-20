import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  DEFAULT_MASKED_ADMIN_EMAIL,
  OtpApiError,
  fetchAdminLoginConfig,
  verifyAdminAccessCode,
  requestLoginOtp,
  verifyLoginOtp,
  requestPasswordResetOtp,
  confirmPasswordResetWithOtp,
} from '../../services/adminOtpService';
import {
  getLockoutStatus,
  recordFailedLoginAttempt,
  syncServerLockout,
  resetLoginAttempts,
  getLogoutReason,
  type LockoutStatus,
} from '../../services/securityService';
import {
  Eye,
  EyeOff,
  AlertCircle,
  AlertTriangle,
  Loader2,
  Clock,
  ArrowLeft,
  ArrowRight,
  Lock,
  Mail,
  RotateCcw,
  ClipboardPaste,
} from '../../components/common/icons';
import { cn } from '../../lib/utils';

type LoginStep = 'code' | 'credentials' | 'login-otp' | 'reset-request' | 'reset-verify';

const EMPTY_SIX = ['', '', '', '', '', ''];
const CURRENT_YEAR = new Date().getFullYear();

interface SequentialCodeInputProps {
  digits: string[];
  onChange: (next: string[]) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
  masked?: boolean;
  hasError?: boolean;
  labelPrefix: string;
  autoFocus?: boolean;
}

/**
 * Strictly sequential 6-digit input grid:
 * Slot N+1 remains locked until slots 0..N contain digits.
 */
function SequentialCodeInput({
  digits,
  onChange,
  onComplete,
  disabled = false,
  masked = false,
  hasError = false,
  labelPrefix,
  autoFocus = false,
}: SequentialCodeInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const firstEmptyIndex = digits.findIndex((d) => d === '');
  const activeSlot = firstEmptyIndex === -1 ? 5 : firstEmptyIndex;

  useEffect(() => {
    if (autoFocus && !disabled) {
      const timer = setTimeout(() => refs.current[activeSlot]?.focus(), 80);
      return () => clearTimeout(timer);
    }
  }, [autoFocus, disabled, activeSlot]);

  const focusSlot = (index: number) => {
    requestAnimationFrame(() => refs.current[index]?.focus());
  };

  const handleInput = (index: number, raw: string) => {
    if (disabled || index > activeSlot) return;

    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned && raw !== '') return;

    const next = [...digits];

    if (cleaned.length > 1) {
      const chars = cleaned.slice(0, 6 - index).split('');
      chars.forEach((char, offset) => {
        next[index + offset] = char;
      });
      onChange(next);
      const nextEmpty = next.findIndex((d) => d === '');
      focusSlot(nextEmpty === -1 ? 5 : nextEmpty);
      if (next.every(Boolean)) onComplete?.(next.join(''));
      return;
    }

    if (!cleaned) {
      for (let i = index; i < 6; i++) next[i] = '';
      onChange(next);
      focusSlot(Math.max(0, index));
      return;
    }

    next[index] = cleaned;
    onChange(next);

    if (index < 5) {
      focusSlot(index + 1);
    }
    if (next.every(Boolean)) {
      onComplete?.(next.join(''));
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;

    if (e.key === 'Backspace') {
      e.preventDefault();
      const next = [...digits];
      if (next[index]) {
        for (let i = index; i < 6; i++) next[i] = '';
        onChange(next);
        focusSlot(index);
      } else if (index > 0) {
        for (let i = index - 1; i < 6; i++) next[i] = '';
        onChange(next);
        focusSlot(index - 1);
      }
      return;
    }

    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      focusSlot(index - 1);
    } else if (e.key === 'ArrowRight' && index < activeSlot) {
      e.preventDefault();
      focusSlot(index + 1);
    }
  };

  const handlePaste = (index: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    if (disabled || index > activeSlot) return;

    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6 - index);
    if (!pasted) return;

    const next = [...digits];
    pasted.split('').forEach((char, offset) => {
      next[index + offset] = char;
    });
    onChange(next);
    const nextEmpty = next.findIndex((d) => d === '');
    focusSlot(nextEmpty === -1 ? 5 : nextEmpty);
    if (next.every(Boolean)) onComplete?.(next.join(''));
  };

  return (
    <div
      className="flex items-center gap-1.5 sm:gap-2"
      onClick={(e) => {
        if (disabled) return;
        const target = e.target as HTMLElement;
        if (target.dataset?.locked === 'true') {
          focusSlot(activeSlot);
        }
      }}
    >
      {digits.map((digit, index) => {
        const isLocked = disabled || index > activeSlot;
        const isCurrent = !disabled && index === activeSlot;

        return (
          <React.Fragment key={index}>
            {index === 3 && (
              <span
                aria-hidden="true"
                className="w-2.5 h-[2px] rounded-full bg-white/20 shrink-0 mx-0.5"
              />
            )}
            <div
              data-locked={isLocked ? 'true' : 'false'}
              className="relative flex-1 min-w-0"
            >
              <input
                ref={(el) => {
                  refs.current[index] = el;
                }}
                type={masked ? 'password' : 'text'}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={1}
                value={digit}
                tabIndex={isLocked ? -1 : 0}
                aria-label={`${labelPrefix} digit ${index + 1}`}
                onChange={(e) => handleInput(index, e.target.value)}
                onKeyDown={(e) => handleKeyDown(index, e)}
                onPaste={(e) => handlePaste(index, e)}
                disabled={isLocked}
                className={cn(
                  'h-[54px] w-full rounded-lg border text-center font-mono text-xl font-bold outline-none transition-all duration-150',
                  digit && 'animate-digit-pop',
                  hasError
                    ? 'border-red-500/70 bg-red-500/10 text-red-200 ring-2 ring-red-500/15'
                    : isCurrent
                    ? 'border-white/35 bg-white/[0.1] text-white shadow-[0_0_24px_-8px_rgba(239,68,68,0.55)]'
                    : digit
                    ? 'border-white/20 bg-white/[0.07] text-white'
                    : 'border-white/[0.08] bg-white/[0.03] text-slate-600 cursor-not-allowed'
                )}
              />
              {isCurrent && !hasError && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-gradient-to-r from-red-500/40 via-red-500 to-red-500/40"
                />
              )}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}

function getPasswordStrength(pw: string): { label: string; score: number; color: string } {
  if (!pw) return { label: '', score: 0, color: 'bg-white/15' };
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { label: 'Weak', score: 1, color: 'bg-red-500' };
  if (score === 2) return { label: 'Fair', score: 2, color: 'bg-amber-400' };
  return { label: 'Strong', score: 3, color: 'bg-emerald-400' };
}

export default function AdminLoginPage() {
  const { signIn, isAdmin, loading } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [step, setStep] = useState<LoginStep>('code');
  const [maskedAdminEmail, setMaskedAdminEmail] = useState(DEFAULT_MASKED_ADMIN_EMAIL);

  const [lockout, setLockout] = useState<LockoutStatus>(getLockoutStatus());
  const [logoutNotice, setLogoutNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isShaking, setIsShaking] = useState(false);

  const [codeToken, setCodeToken] = useState<string | null>(null);
  const [codeDigits, setCodeDigits] = useState<string[]>([...EMPTY_SIX]);
  const [maskCode, setMaskCode] = useState(false);

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [otpDigits, setOtpDigits] = useState<string[]>([...EMPTY_SIX]);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [devTestOtp, setDevTestOtp] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [successFlash, setSuccessFlash] = useState(false);

  const triggerSuccessFlash = () => {
    setSuccessFlash(true);
    setTimeout(() => setSuccessFlash(false), 1000);
  };

  useEffect(() => {
    if (!loading && isAdmin) {
      navigate('/admin', { replace: true });
    }
  }, [loading, isAdmin, navigate]);

  // Prevent search engines from indexing admin login page
  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const created = !meta;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
    }
    const prevContent = meta.content;
    meta.content = 'noindex, nofollow, noarchive';
    return () => {
      if (created && meta?.parentNode) {
        meta.parentNode.removeChild(meta);
      } else if (meta) {
        meta.content = prevContent || 'index, follow';
      }
    };
  }, []);

  useEffect(() => {
    const storedReason = getLogoutReason();
    if (storedReason) {
      setLogoutNotice(storedReason);
    } else if (location.state?.reason === 'inactivity') {
      setLogoutNotice('Session ended after 15 minutes of inactivity.');
    } else if (location.state?.reason === 'expired') {
      setLogoutNotice('Maximum 8-hour session lifetime reached. Please sign in again.');
    }
  }, [location]);

  useEffect(() => {
    fetchAdminLoginConfig().then((cfg) => {
      if (cfg.maskedEmail) setMaskedAdminEmail(cfg.maskedEmail);
      if (cfg.lockout?.isLocked && cfg.lockout.remainingSeconds > 0) {
        setLockout(syncServerLockout(cfg.lockout.remainingSeconds));
      }
    });
  }, []);

  useEffect(() => {
    if (!lockout.isLocked) return;
    const timer = setInterval(() => {
      const nextStatus = getLockoutStatus();
      setLockout(nextStatus);
      if (!nextStatus.isLocked) {
        clearInterval(timer);
        toast.info('Lockout Expired', 'You can try signing in again.');
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [lockout.isLocked, toast]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const triggerError = (msg: string) => {
    setError(msg);
    setIsShaking(true);
    setTimeout(() => setIsShaking(false), 450);
  };

  const formatSeconds = (totalSeconds: number) => {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const handleAuthFailure = (err: unknown, identifier: string, fallbackMsg: string) => {
    if (err instanceof OtpApiError && (err.locked || err.statusCode === 429)) {
      const status = syncServerLockout(err.retryAfterSeconds || 300);
      setLockout(status);
      triggerError('Too many failed attempts (5/5). Locked for 5 minutes.');
      return;
    }
    const status = recordFailedLoginAttempt(identifier);
    setLockout(status);
    const msg = err instanceof Error ? err.message : fallbackMsg;
    triggerError(
      status.isLocked
        ? 'Too many failed attempts (5/5). Locked for 5 minutes.'
        : msg
    );
  };

  // Step 1: Server-side 6-digit Security Code verification (5 fails -> 5 min Supabase lock)
  const handleVerifyAdminCode = async (submittedCode?: string) => {
    if (lockout.isLocked || submitting) return;

    const cleanCode = (submittedCode ?? codeDigits.join('')).replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      triggerError('Enter all 6 digits in sequence.');
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const res = await verifyAdminAccessCode(cleanCode);
      setCodeToken(res.codeToken);
      if (res.maskedEmail) setMaskedAdminEmail(res.maskedEmail);
      resetLoginAttempts();
      setLockout(getLockoutStatus());
      triggerSuccessFlash();
      setStep('credentials');
    } catch (err: unknown) {
      setCodeDigits([...EMPTY_SIX]);
      handleAuthFailure(err, 'admin_code', 'Incorrect admin security code.');
    } finally {
      setSubmitting(false);
    }
  };

  // Step 2: Verify Password against Fixed Masked Gmail & Send Email OTP
  const handleSendLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockout.isLocked || submitting) return;

    if (!codeToken) {
      setStep('code');
      triggerError('Please enter your 6-digit security passcode first.');
      return;
    }
    if (!password.trim()) {
      triggerError('Password is required.');
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const res = await requestLoginOtp({
        codeToken,
        email: maskedAdminEmail,
        password,
      });
      setChallengeToken(res.challengeToken);
      setDevTestOtp(res.devTestOtp ?? null);
      setOtpDigits([...EMPTY_SIX]);
      setResendCooldown(30);
      resetLoginAttempts();
      setLockout(getLockoutStatus());
      triggerSuccessFlash();
      setStep('login-otp');
      toast.success(
        res.isDevTestMode ? 'Test OTP Generated' : 'OTP Sent',
        res.isDevTestMode
          ? `Local test OTP: ${res.devTestOtp}`
          : `Login code sent to ${maskedAdminEmail}`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('admin code')) {
        setCodeToken(null);
        setCodeDigits([...EMPTY_SIX]);
        setStep('code');
      }
      handleAuthFailure(err, 'admin_password', 'Incorrect password.');
    } finally {
      setSubmitting(false);
    }
  };

  // Step 3: Verify 6-digit Email OTP & Open Admin Dashboard (5 fails -> 5 min Supabase lock)
  const handleVerifyLoginOtp = async (otpCode?: string) => {
    if (lockout.isLocked || submitting) return;

    const code = (otpCode ?? otpDigits.join('')).replace(/\D/g, '');
    if (code.length !== 6) {
      triggerError('Enter all 6 digits in sequence.');
      return;
    }
    if (!codeToken || !challengeToken) {
      triggerError('Verification session expired. Request a new OTP.');
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const verifyRes = await verifyLoginOtp({
        codeToken,
        email: maskedAdminEmail,
        otp: code,
        challengeToken,
      });

      const resolvedEmail = verifyRes.email;
      if (!resolvedEmail) {
        triggerError('Unable to resolve verified admin account.');
        return;
      }
      const { error: signInError } = await signIn(resolvedEmail, password);
      if (signInError) {
        triggerError(signInError.message);
        return;
      }

      resetLoginAttempts();
      setDevTestOtp(null);
      triggerSuccessFlash();
      toast.success('Signed In', 'Welcome back to BIG X SPORTS 360.');
      setTimeout(() => {
        navigate('/admin', { replace: true });
      }, 650);
    } catch (err: unknown) {
      setOtpDigits([...EMPTY_SIX]);
      handleAuthFailure(err, 'admin_otp', 'Incorrect OTP code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendLoginOtp = async () => {
    if (resendCooldown > 0 || submitting || !codeToken || lockout.isLocked) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await requestLoginOtp({
        codeToken,
        email: maskedAdminEmail,
        password,
      });
      setChallengeToken(res.challengeToken);
      setDevTestOtp(res.devTestOtp ?? null);
      setOtpDigits([...EMPTY_SIX]);
      setResendCooldown(30);
      toast.info(
        res.isDevTestMode ? 'New Test OTP' : 'OTP Resent',
        res.isDevTestMode
          ? `Test OTP: ${res.devTestOtp}`
          : `Sent a fresh code to ${maskedAdminEmail}`
      );
    } catch (err: unknown) {
      handleAuthFailure(err, 'admin_password', 'Could not resend OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  // Reset Password: Request Email OTP
  const handleSendResetOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (lockout.isLocked || submitting || resendCooldown > 0) return;

    if (!codeToken) {
      setStep('code');
      triggerError('Please enter your 6-digit security passcode first.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const res = await requestPasswordResetOtp({
        codeToken,
        email: maskedAdminEmail,
      });
      setChallengeToken(res.challengeToken);
      setDevTestOtp(res.devTestOtp ?? null);
      setOtpDigits([...EMPTY_SIX]);
      setResendCooldown(30);
      setStep('reset-verify');
      toast.success(
        res.isDevTestMode ? 'Test Reset OTP' : 'Reset OTP Sent',
        res.isDevTestMode
          ? `Test Reset OTP: ${res.devTestOtp}`
          : `Code sent to ${maskedAdminEmail}`
      );
    } catch (err: unknown) {
      handleAuthFailure(err, 'admin_reset', 'Failed to send reset OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  // Reset Password: Verify OTP & Update Password
  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || lockout.isLocked) return;

    const code = otpDigits.join('').replace(/\D/g, '');
    if (code.length !== 6) {
      triggerError('Enter all 6 digits in sequence.');
      return;
    }
    if (!codeToken || !challengeToken) {
      triggerError('Reset session expired. Request a new OTP.');
      return;
    }
    if (newPassword.length < 8) {
      triggerError('Password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      triggerError('Passwords do not match.');
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      await confirmPasswordResetWithOtp({
        codeToken,
        email: maskedAdminEmail,
        otp: code,
        challengeToken,
        newPassword,
      });

      resetLoginAttempts();
      setLockout(getLockoutStatus());
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setOtpDigits([...EMPTY_SIX]);
      setChallengeToken(null);
      setDevTestOtp(null);
      triggerSuccessFlash();
      setStep('credentials');
      toast.success('Password Updated', 'Sign in now with your new password.');
    } catch (err: unknown) {
      setOtpDigits([...EMPTY_SIX]);
      handleAuthFailure(err, 'admin_reset_otp', 'Unable to reset password.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#060b16]">
        <Loader2 className="w-7 h-7 text-red-500 animate-spin" />
      </div>
    );
  }

  const isResetFlow = step === 'reset-request' || step === 'reset-verify';
  const stepOrder = ['code', 'credentials', 'login-otp'] as const;
  const activeStepIndex = stepOrder.findIndex((s) => s === step);
  const strength = getPasswordStrength(newPassword);

  const stageLabel =
    step === 'code'
      ? 'Step 01 · Security Code'
      : step === 'credentials'
      ? 'Step 02 · Password'
      : step === 'login-otp'
      ? 'Step 03 · Email OTP'
      : 'Password Recovery';

  const primaryBtnClass =
    'group w-full h-12 rounded-lg bg-gradient-to-b from-red-500 to-red-600 hover:from-red-500 hover:to-red-500 active:scale-[0.99] disabled:from-white/[0.06] disabled:to-white/[0.06] disabled:border disabled:border-white/[0.08] disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed text-white text-sm font-bold tracking-[-0.01em] transition-all flex items-center justify-center gap-2 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_28px_-8px_rgba(220,38,38,0.6)]';

  const inputBaseClass =
    'w-full h-11 rounded-md border border-white/[0.12] bg-white/[0.04] hover:border-white/20 focus:bg-white/[0.08] focus:border-red-500/80 focus:ring-2 focus:ring-red-500/20 text-[16px] sm:text-sm font-medium text-white placeholder-slate-500 outline-none transition-all';

  const stepMeta = [
    { id: 'code', label: 'Passcode' },
    { id: 'credentials', label: 'Password' },
    { id: 'login-otp', label: 'OTP' },
  ] as const;

  return (
    <div className="relative min-h-screen w-full flex flex-col bg-[#060b16] text-white antialiased overflow-x-clip">
      {/* ================================================= */}
      {/* FULL-BLEED CINEMATIC STADIUM BACKGROUND           */}
      {/* ================================================= */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <img
          src="/admin-stadium.jpg"
          alt=""
          className="animate-stadium-drift w-full h-full object-cover object-center opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#060b16]/80 via-[#091122]/75 to-[#040811]/95" />
        {/* Subtle Dot Grid Texture */}
        <div
          className="absolute inset-0 opacity-[0.16]"
          style={{
            backgroundImage: 'radial-gradient(rgba(148,163,184,0.45) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />
        {/* Ambient Broadcast Glow */}
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[560px] h-[340px] rounded-full bg-red-600/15 blur-[120px]" />
      </div>

      {/* ================================================= */}
      {/* MINIMAL FLOATING TOP BAR                          */}
      {/* ================================================= */}
      <header className="relative z-10 w-full max-w-[1320px] mx-auto px-5 sm:px-8 pt-6 flex items-center justify-between gap-4">
        <Link to="/" className="inline-flex items-center hover:opacity-90 transition-opacity">
          <img
            src="/logo.png"
            alt="BIG X SPORTS 360"
            className="h-8 sm:h-9 w-auto object-contain"
          />
        </Link>

        <Link
          to="/"
          className="group inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 hover:text-white backdrop-blur-md transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5 group-hover:-translate-x-0.5 transition-transform" />
          <span>Back to website</span>
        </Link>
      </header>

      {/* ================================================= */}
      {/* CENTERED SCULPTED OBSIDIAN CARD                   */}
      {/* ================================================= */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-10">
        <div className={cn('w-full max-w-[432px]', isShaking && 'animate-shake')}>
          {/* Brand Console Heading */}
          <div className="mb-6 text-center space-y-1.5">
            <span className="inline-flex items-center gap-2 text-[10.5px] font-extrabold uppercase tracking-[0.18em] text-red-400">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
              BIG X Control Console
            </span>
            <h1 className="text-2xl sm:text-[28px] font-black tracking-tight text-white leading-tight">
              Admin Sign In
            </h1>
          </div>

          {/* 1px Gradient Rim Wrapper */}
          <div
            className={cn(
              'p-px rounded-xl transition-all duration-200 shadow-[0_40px_90px_-24px_rgba(0,0,0,0.92)]',
              successFlash
                ? 'bg-gradient-to-b from-emerald-400/70 via-emerald-500/30 to-emerald-500/10'
                : error
                ? 'bg-gradient-to-b from-red-400/70 via-red-500/30 to-red-500/10'
                : 'bg-gradient-to-b from-white/25 via-white/[0.1] to-white/[0.03]'
            )}
          >
            <div className="relative rounded-[11px] bg-[#0a1222]/90 backdrop-blur-2xl overflow-hidden">
              {/* Subtle Top Specular Crimson Beam */}
              <div
                aria-hidden="true"
                className={cn(
                  'h-[1.5px] w-full bg-gradient-to-r from-transparent to-transparent',
                  successFlash ? 'via-emerald-400' : 'via-red-500/90'
                )}
              />

              {/* Single Unified Card Padding */}
              <div className="p-6 sm:p-8">
                {/* Ultra-Minimal Expanding Dot Step Indicator */}
                {!isResetFlow ? (
                  <div className="mb-6 flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">
                      Step {activeStepIndex + 1} of 3
                    </span>
                    <div className="flex items-center gap-1.5" aria-label={`Step ${activeStepIndex + 1} of 3`}>
                      {stepMeta.map((item, idx) => {
                        const isDone = idx < activeStepIndex;
                        const isActive = idx === activeStepIndex;
                        return (
                          <span
                            key={item.id}
                            title={item.label}
                            className={cn(
                              'h-1.5 rounded-full transition-all duration-300',
                              isActive
                                ? 'w-6 bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.6)]'
                                : isDone
                                ? 'w-2.5 bg-emerald-400'
                                : 'w-1.5 bg-white/15'
                            )}
                          />
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="mb-6 flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-red-400">
                      {stageLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setDevTestOtp(null);
                        setOtpDigits([...EMPTY_SIX]);
                        setStep('credentials');
                      }}
                      className="text-xs font-bold text-slate-400 hover:text-white transition-colors cursor-pointer"
                    >
                      ← Back to sign in
                    </button>
                  </div>
                )}

              {/* Session Timeout Notice */}
              {logoutNotice && (
                <div className="mb-4 p-3 rounded-md bg-amber-500/10 border border-amber-400/25 text-amber-200 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                  <span className="flex-1 leading-relaxed">{logoutNotice}</span>
                  <button
                    type="button"
                    onClick={() => setLogoutNotice(null)}
                    aria-label="Dismiss notice"
                    className="text-amber-300 hover:text-white font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Lockout Banner */}
              {lockout.isLocked && (
                <div className="mb-4 p-3 rounded-md bg-red-500/10 border border-red-400/30 text-red-200 text-xs space-y-1">
                  <div className="flex items-center justify-between font-bold">
                    <span>Temporarily locked</span>
                    <span className="inline-flex items-center gap-1 font-mono text-red-300">
                      <Clock className="w-3.5 h-3.5" />
                      {formatSeconds(lockout.remainingSeconds)}
                    </span>
                  </div>
                  <p className="text-red-200/80 leading-relaxed">
                    Too many failed attempts. Please wait until the timer expires.
                  </p>
                </div>
              )}

              {/* Inline Error Banner */}
              {error && (
                <div className="mb-4 p-3 rounded-md bg-red-500/10 border border-red-400/30 text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                  <span className="leading-relaxed">{error}</span>
                </div>
              )}

              {/* Animated Step Content */}
              <div key={step} className="animate-step-in">
                {/* ================================================= */}
                {/* STEP 1: 6-DIGIT SECURITY PASSCODE                 */}
                {/* ================================================= */}
                {step === 'code' && (
                  <div>
                    <h2 className="text-[21px] font-extrabold text-white tracking-tight leading-tight">
                      Enter your passcode
                    </h2>
                    <p className="mt-1 text-[13px] text-slate-400">
                      Enter your 6-digit security code to continue.
                    </p>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleVerifyAdminCode();
                      }}
                      className="mt-5 space-y-5"
                    >
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-slate-300">
                            Security passcode
                          </span>
                          <div className="flex items-center gap-3">
                            {codeDigits.some(Boolean) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCodeDigits([...EMPTY_SIX]);
                                  setError(null);
                                }}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" /> Clear
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setMaskCode((prev) => !prev)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                            >
                              {maskCode ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5" />
                              )}
                              {maskCode ? 'Show' : 'Hide'}
                            </button>
                          </div>
                        </div>

                        <SequentialCodeInput
                          digits={codeDigits}
                          onChange={(next) => {
                            setCodeDigits(next);
                            setError(null);
                          }}
                          onComplete={(code) => handleVerifyAdminCode(code)}
                          disabled={lockout.isLocked || submitting}
                          masked={maskCode}
                          hasError={Boolean(error)}
                          labelPrefix="Security passcode"
                          autoFocus
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={codeDigits.some((d) => !d) || lockout.isLocked || submitting}
                        className={primaryBtnClass}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" /> Verifying...
                          </>
                        ) : (
                          <>
                            Continue
                            <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                          </>
                        )}
                      </button>
                    </form>
                  </div>
                )}

                {/* ================================================= */}
                {/* STEP 2: ACCOUNT IDENTITY + PASSWORD               */}
                {/* ================================================= */}
                {step === 'credentials' && (
                  <div>
                    <h2 className="text-[21px] font-extrabold text-white tracking-tight leading-tight">
                      Confirm password
                    </h2>
                    <p className="mt-1 text-[13px] text-slate-400">
                      Enter your password to receive a login OTP.
                    </p>

                    {/* Verified Account Identity Chip */}
                    <div className="mt-4 p-2.5 rounded-md bg-white/[0.04] border border-white/[0.1] flex items-center gap-3">
                      <div className="w-9 h-9 rounded-md bg-gradient-to-br from-red-600 to-rose-700 text-white text-[11px] font-black tracking-tight flex items-center justify-center shrink-0">
                        BX
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">
                          {maskedAdminEmail}
                        </p>
                        <p className="text-[10.5px] font-semibold text-emerald-400 inline-flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                          Passcode verified
                        </p>
                      </div>
                    </div>

                    <form onSubmit={handleSendLoginOtp} className="mt-4 space-y-4">
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label
                            htmlFor="admin-password"
                            className="text-xs font-semibold text-slate-300"
                          >
                            Password
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setError(null);
                              setStep('reset-request');
                            }}
                            className="text-xs font-semibold text-red-400 hover:text-red-300 hover:underline underline-offset-4 cursor-pointer"
                          >
                            Forgot password?
                          </button>
                        </div>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="admin-password"
                            type={showPassword ? 'text' : 'password'}
                            value={password}
                            onChange={(e) => {
                              setPassword(e.target.value);
                              setError(null);
                            }}
                            required
                            autoFocus
                            disabled={submitting || lockout.isLocked}
                            placeholder="Enter password"
                            className={cn(inputBaseClass, 'pl-10 pr-10')}
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer p-0.5"
                          >
                            {showPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={submitting || lockout.isLocked || !password}
                        className={primaryBtnClass}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" /> Sending OTP...
                          </>
                        ) : (
                          <>
                            Continue with OTP
                            <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                          </>
                        )}
                      </button>
                    </form>
                  </div>
                )}

                {/* ================================================= */}
                {/* STEP 3: SEQUENTIAL LOGIN OTP                      */}
                {/* ================================================= */}
                {step === 'login-otp' && (
                  <div>
                    <h2 className="text-[21px] font-extrabold text-white tracking-tight leading-tight">
                      Verify email OTP
                    </h2>
                    <p className="mt-1 text-[13px] text-slate-400">
                      Code sent to{' '}
                      <span className="font-semibold text-white">{maskedAdminEmail}</span>
                    </p>

                    {devTestOtp && (
                      <div className="mt-3.5 px-3 py-2 rounded-md bg-white/[0.04] border border-white/10 flex items-center justify-between text-xs">
                        <span className="text-slate-300">
                          Test OTP:{' '}
                          <strong className="font-mono text-white">{devTestOtp}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setOtpDigits(devTestOtp.split(''));
                            handleVerifyLoginOtp(devTestOtp);
                          }}
                          className="font-bold text-red-400 hover:text-red-300 hover:underline cursor-pointer"
                        >
                          Fill &amp; Verify
                        </button>
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleVerifyLoginOtp();
                      }}
                      className="mt-5 space-y-5"
                    >
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-slate-300">
                            6-digit login OTP
                          </span>
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const text = (await navigator.clipboard.readText())
                                    .replace(/\D/g, '')
                                    .slice(0, 6);
                                  if (text.length === 6) {
                                    setOtpDigits(text.split(''));
                                    setError(null);
                                    handleVerifyLoginOtp(text);
                                  } else if (text.length > 0) {
                                    const next = [...EMPTY_SIX];
                                    text.split('').forEach((c, i) => {
                                      next[i] = c;
                                    });
                                    setOtpDigits(next);
                                    setError(null);
                                  } else {
                                    triggerError('No 6-digit OTP found in clipboard.');
                                  }
                                } catch {
                                  triggerError(
                                    'Clipboard access blocked. Paste directly into the first box.'
                                  );
                                }
                              }}
                              disabled={submitting || lockout.isLocked}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-red-400 hover:text-red-300 disabled:opacity-50 cursor-pointer"
                            >
                              <ClipboardPaste className="w-3 h-3" /> Paste
                            </button>
                            {otpDigits.some(Boolean) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOtpDigits([...EMPTY_SIX]);
                                  setError(null);
                                }}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" /> Clear
                              </button>
                            )}
                          </div>
                        </div>

                        <SequentialCodeInput
                          digits={otpDigits}
                          onChange={(next) => {
                            setOtpDigits(next);
                            setError(null);
                          }}
                          onComplete={(code) => handleVerifyLoginOtp(code)}
                          disabled={submitting || lockout.isLocked}
                          hasError={Boolean(error)}
                          labelPrefix="Login OTP"
                          autoFocus
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={otpDigits.some((d) => !d) || submitting || lockout.isLocked}
                        className={primaryBtnClass}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" /> Signing In...
                          </>
                        ) : (
                          <>
                            Verify &amp; Sign In
                            <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                          </>
                        )}
                      </button>

                      <div className="flex items-center justify-between text-xs pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setDevTestOtp(null);
                            setOtpDigits([...EMPTY_SIX]);
                            setStep('credentials');
                          }}
                          className="font-semibold text-slate-400 hover:text-white cursor-pointer"
                        >
                          ← Back
                        </button>

                        <button
                          type="button"
                          onClick={handleResendLoginOtp}
                          disabled={resendCooldown > 0 || submitting}
                          className="font-semibold text-red-400 hover:text-red-300 disabled:text-slate-500 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {/* ================================================= */}
                {/* STEP 4A: REQUEST PASSWORD RESET OTP               */}
                {/* ================================================= */}
                {step === 'reset-request' && (
                  <div>
                    <h2 className="text-[21px] font-extrabold text-white tracking-tight leading-tight">
                      Reset password
                    </h2>
                    <p className="mt-1 text-[13px] text-slate-400 leading-relaxed">
                      We will send a 6-digit recovery OTP to your admin account.
                    </p>

                    <form onSubmit={handleSendResetOtp} className="mt-5 space-y-4">
                      <div>
                        <label
                          htmlFor="reset-admin-email"
                          className="block text-xs font-semibold text-slate-300 mb-1.5"
                        >
                          Admin account
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reset-admin-email"
                            type="text"
                            value={maskedAdminEmail}
                            readOnly
                            tabIndex={-1}
                            className="w-full h-11 pl-10 pr-10 rounded-md border border-white/[0.1] bg-white/[0.04] text-sm font-medium text-slate-300 outline-none cursor-default select-none"
                          />
                          <Lock className="w-3.5 h-3.5 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={submitting || lockout.isLocked}
                        className={primaryBtnClass}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" /> Sending Reset OTP...
                          </>
                        ) : (
                          <>
                            Send Reset OTP
                            <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                          </>
                        )}
                      </button>
                    </form>
                  </div>
                )}

                {/* ================================================= */}
                {/* STEP 4B: SEQUENTIAL RESET OTP + NEW PASSWORD      */}
                {/* ================================================= */}
                {step === 'reset-verify' && (
                  <div>
                    <h2 className="text-[21px] font-extrabold text-white tracking-tight leading-tight">
                      Set new password
                    </h2>
                    <p className="mt-1 text-[13px] text-slate-400 leading-relaxed">
                      Enter the OTP sent to{' '}
                      <span className="font-semibold text-white">{maskedAdminEmail}</span> and
                      choose a new password.
                    </p>

                    {devTestOtp && (
                      <div className="mt-3.5 px-3 py-2 rounded-md bg-white/[0.04] border border-white/10 flex items-center justify-between text-xs">
                        <span className="text-slate-300">
                          Test OTP:{' '}
                          <strong className="font-mono text-white">{devTestOtp}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setOtpDigits(devTestOtp.split(''))}
                          className="font-bold text-red-400 hover:text-red-300 hover:underline cursor-pointer"
                        >
                          Auto-fill OTP
                        </button>
                      </div>
                    )}

                    <form onSubmit={handleConfirmResetPassword} className="mt-5 space-y-4">
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-semibold text-slate-300">
                            6-digit reset OTP
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSendResetOtp()}
                            disabled={resendCooldown > 0 || submitting}
                            className="text-xs font-semibold text-red-400 hover:underline disabled:opacity-50 cursor-pointer"
                          >
                            {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                          </button>
                        </div>

                        <SequentialCodeInput
                          digits={otpDigits}
                          onChange={(next) => {
                            setOtpDigits(next);
                            setError(null);
                          }}
                          disabled={submitting}
                          hasError={Boolean(error)}
                          labelPrefix="Reset OTP"
                          autoFocus
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-xs font-semibold text-slate-300">
                            New password
                          </label>
                          {strength.label && (
                            <span className="text-[11px] font-bold text-slate-400">
                              {strength.label}
                            </span>
                          )}
                        </div>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type={showNewPassword ? 'text' : 'password'}
                            value={newPassword}
                            onChange={(e) => {
                              setNewPassword(e.target.value);
                              setError(null);
                            }}
                            required
                            minLength={8}
                            disabled={submitting}
                            placeholder="Minimum 8 characters"
                            className={cn(inputBaseClass, 'pl-10 pr-10')}
                          />
                          <button
                            type="button"
                            onClick={() => setShowNewPassword((prev) => !prev)}
                            aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer p-0.5"
                          >
                            {showNewPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                        {newPassword && (
                          <div className="mt-2 grid grid-cols-3 gap-1">
                            {[1, 2, 3].map((bar) => (
                              <span
                                key={bar}
                                className={cn(
                                  'h-1 rounded-full transition-colors',
                                  bar <= strength.score ? strength.color : 'bg-white/10'
                                )}
                              />
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                          Confirm password
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type={showNewPassword ? 'text' : 'password'}
                            value={confirmPassword}
                            onChange={(e) => {
                              setConfirmPassword(e.target.value);
                              setError(null);
                            }}
                            required
                            minLength={8}
                            disabled={submitting}
                            placeholder="Re-enter new password"
                            className={cn(inputBaseClass, 'pl-10 pr-3.5')}
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={
                          submitting ||
                          otpDigits.some((d) => !d) ||
                          !newPassword ||
                          !confirmPassword
                        }
                        className={primaryBtnClass}
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" /> Updating Password...
                          </>
                        ) : (
                          'Update Password'
                        )}
                      </button>
                    </form>
                  </div>
                )}
              </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="relative z-10 w-full pb-6 text-center text-[11px] font-medium text-slate-500">
        © {CURRENT_YEAR} BIG X SPORTS 360
      </footer>
    </div>
  );
}
