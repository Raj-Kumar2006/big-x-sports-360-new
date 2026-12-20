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
  Check,
} from '../../components/common/icons';
import { cn } from '../../lib/utils';
import AdminMascotPets, { type MascotMood } from '../../components/admin/AdminMascotPets';

type LoginStep = 'code' | 'credentials' | 'login-otp' | 'reset-request' | 'reset-verify';

const EMPTY_SIX = ['', '', '', '', '', ''];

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
      className="grid grid-cols-6 gap-2 sm:gap-2.5"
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
          <div key={index} data-locked={isLocked ? 'true' : 'false'}>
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
                'h-[52px] w-full rounded-xl border text-center font-mono text-lg font-semibold outline-none transition-all duration-150',
                digit && 'animate-digit-pop',
                hasError
                  ? 'border-red-400 bg-red-50/80 text-red-700 ring-[3px] ring-red-500/10'
                  : isCurrent
                  ? 'border-zinc-950 bg-white text-zinc-950 ring-[3px] ring-zinc-950/8 shadow-2xs'
                  : digit
                  ? 'border-zinc-300 bg-white text-zinc-950 shadow-2xs'
                  : 'border-zinc-200/90 bg-zinc-50/70 text-zinc-400 cursor-not-allowed'
              )}
            />
          </div>
        );
      })}
    </div>
  );
}

function getPasswordStrength(pw: string): { label: string; score: number; color: string } {
  if (!pw) return { label: '', score: 0, color: 'bg-zinc-200' };
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw) || /[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { label: 'Weak', score: 1, color: 'bg-red-500' };
  if (score === 2) return { label: 'Fair', score: 2, color: 'bg-amber-500' };
  return { label: 'Strong', score: 3, color: 'bg-emerald-600' };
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
  const [burstKey, setBurstKey] = useState(0);
  const [happyFlash, setHappyFlash] = useState(false);
  const [cursorSpot, setCursorSpot] = useState({ x: 50, y: 30, lx: 0, ly: 0, active: false });

  const triggerHappyCelebration = () => {
    setBurstKey((prev) => prev + 1);
    setHappyFlash(true);
    setTimeout(() => setHappyFlash(false), 1200);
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
      triggerHappyCelebration();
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
      triggerHappyCelebration();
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
      triggerHappyCelebration();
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
      triggerHappyCelebration();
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
      <div className="min-h-screen flex items-center justify-center bg-white">
        <Loader2 className="w-7 h-7 text-red-600 animate-spin" />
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
    'btn-shimmer group w-full h-11 rounded-xl bg-zinc-950 hover:bg-zinc-800 active:scale-[0.99] disabled:bg-zinc-100 disabled:hover:bg-zinc-100 disabled:border disabled:border-zinc-200/80 disabled:text-zinc-400 disabled:shadow-none disabled:cursor-not-allowed text-white text-[13.5px] font-semibold tracking-[-0.01em] transition-all flex items-center justify-center gap-2 cursor-pointer shadow-[0_1px_2px_rgba(0,0,0,0.08)]';

  const inputBaseClass =
    'w-full h-11 rounded-xl border border-zinc-200/90 bg-zinc-50/60 hover:border-zinc-300 focus:bg-white focus:border-zinc-950 focus:ring-[3px] focus:ring-zinc-950/8 text-sm font-medium text-zinc-950 placeholder-zinc-400 outline-none transition-all';

  const stepMeta = [
    { id: 'code', label: 'Passcode' },
    { id: 'credentials', label: 'Password' },
    { id: 'login-otp', label: 'Verify OTP' },
  ] as const;

  // Live mascot mood & horizontal eye-tracking synced to current login step
  const codeCount = codeDigits.filter(Boolean).length;
  const otpCount = otpDigits.filter(Boolean).length;

  let mascotLookX = 0;
  let mascotLookY = 0.25;
  if (step === 'code' && codeCount > 0) {
    mascotLookX = Math.min(0.85, (codeCount / 6) * 1.7 - 0.85);
    mascotLookY = 0.9;
  } else if ((step === 'login-otp' || step === 'reset-verify') && otpCount > 0) {
    mascotLookX = Math.min(0.85, (otpCount / 6) * 1.7 - 0.85);
    mascotLookY = 0.9;
  } else if (step === 'credentials' && password.length > 0) {
    mascotLookX = Math.min(0.75, (password.length / 16) * 1.5 - 0.75);
    mascotLookY = 0.7;
  } else if (cursorSpot.active) {
    mascotLookX = cursorSpot.lx;
    mascotLookY = cursorSpot.ly;
  }

  let mascotMood: MascotMood = 'idle';
  let mascotStatus = 'Ready when you are!';
  if (lockout.isLocked) {
    mascotMood = 'locked';
    mascotStatus = 'Locked — taking a short nap';
  } else if (submitting) {
    mascotMood = 'busy';
    mascotStatus = 'Checking...';
  } else if (happyFlash) {
    mascotMood = 'happy';
    mascotStatus =
      step === 'credentials'
        ? 'Yay! Passcode correct!'
        : step === 'login-otp'
        ? 'Awesome! OTP sent!'
        : 'Welcome back!';
  } else if (error) {
    mascotMood = 'error';
    mascotStatus =
      step === 'code'
        ? 'Wrong passcode!'
        : step === 'credentials'
        ? 'Wrong password!'
        : 'Incorrect code!';
  } else if (step === 'code' && maskCode) {
    mascotMood = 'covering';
    mascotStatus = 'Not peeking!';
  } else if (step === 'credentials' && password.length > 0) {
    mascotMood = showPassword ? 'peeking' : 'covering';
    mascotStatus = showPassword ? 'Just a quick peek...' : 'Eyes closed!';
  } else if (step === 'reset-verify' && newPassword.length > 0) {
    mascotMood = showNewPassword ? 'peeking' : 'covering';
    mascotStatus = showNewPassword ? 'Keep it strong!' : 'Not looking!';
  } else if (step === 'code' && codeCount > 0) {
    mascotMood = 'typing';
    mascotStatus = `${codeCount}/6 digits entered`;
  } else if ((step === 'login-otp' || step === 'reset-verify') && otpCount > 0) {
    mascotMood = 'typing';
    mascotStatus = `${otpCount}/6 OTP entered`;
  } else if (step === 'credentials') {
    mascotStatus = 'Enter your password';
  } else if (step === 'login-otp') {
    mascotStatus = 'Check your inbox!';
  } else if (step === 'reset-request') {
    mascotStatus = 'We will send a code';
  }

  return (
    <div className="min-h-screen w-full flex flex-col lg:flex-row bg-[#f4f5f7] text-zinc-950 antialiased">
      {/* ================================================= */}
      {/* LEFT: DESKTOP STADIUM PHOTOGRAPHY PANEL           */}
      {/* ================================================= */}
      <aside className="relative hidden lg:flex lg:w-[48%] xl:w-[50%] flex-col justify-between overflow-hidden bg-[#0b101b] p-10 xl:p-12 select-none">
        <img
          src="/admin-stadium.jpg"
          alt="Cricket stadium floodlights at night"
          className="animate-stadium-drift absolute inset-0 w-full h-full object-cover object-center"
        />
        {/* Clean Editorial Scrim */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-black/65 via-black/20 to-black/80"
        />

        {/* Top Logo */}
        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" className="inline-block hover:opacity-90 transition-opacity">
            <img
              src="/logo.png"
              alt="BIG X SPORTS 360"
              className="h-9 xl:h-10 w-auto object-contain"
            />
          </Link>
        </div>

        {/* Bottom Editorial Copy */}
        <div className="relative z-10 max-w-md space-y-3 text-white">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/75">
            Editorial &amp; Live Operations
          </p>
          <h1 className="text-2xl xl:text-[32px] font-bold tracking-tight leading-[1.18]">
            Everything that powers BIG X SPORTS 360, managed from one place.
          </h1>
          <div className="pt-3 flex items-center gap-3 text-xs text-white/65 border-t border-white/15">
            <span>bigxsports360.com</span>
            <span aria-hidden="true">·</span>
            <span>© 2026</span>
          </div>
        </div>
      </aside>

      {/* ================================================= */}
      {/* MOBILE: TOP STADIUM PHOTO HEADER                  */}
      {/* ================================================= */}
      <div className="relative lg:hidden h-36 sm:h-44 w-full overflow-hidden bg-[#0b101b] shrink-0">
        <img
          src="/admin-stadium.jpg"
          alt="Cricket stadium floodlights at night"
          className="animate-stadium-drift absolute inset-0 w-full h-full object-cover object-center"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-black/65 via-black/35 to-black/70"
        />
        <div className="relative z-10 h-full px-5 pt-5 pb-8 flex items-start justify-between">
          <Link to="/" className="inline-block hover:opacity-90 transition-opacity">
            <img
              src="/logo.png"
              alt="BIG X SPORTS 360"
              className="h-8 w-auto object-contain"
            />
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/15 hover:bg-white/25 backdrop-blur-sm border border-white/20 text-xs font-semibold text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Website</span>
          </Link>
        </div>
      </div>

      {/* ================================================= */}
      {/* RIGHT: CLEAN ALABASTER STUDIO + MASCOT PETS       */}
      {/* ================================================= */}
      <div
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
          const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
          setCursorSpot({
            x: nx * 100,
            y: ny * 100,
            lx: Math.max(-1, Math.min(1, (nx - 0.5) * 2.2)),
            ly: Math.max(-1, Math.min(1, (ny - 0.34) * 2.4)),
            active: true,
          });
        }}
        onMouseLeave={() => setCursorSpot((prev) => ({ ...prev, active: false }))}
        className="relative flex-1 flex flex-col justify-between bg-[#fafafa] rounded-t-2xl lg:rounded-none -mt-5 lg:mt-0 min-h-[calc(100vh-7.75rem)] lg:min-h-screen px-5 sm:px-8 lg:px-12 overflow-hidden"
      >
        {/* Desktop Top Bar */}
        <header className="relative z-10 hidden lg:flex w-full pt-7 items-center justify-end">
          <Link
            to="/"
            className="group inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-zinc-50 border border-zinc-200/80 text-xs font-medium text-zinc-600 hover:text-zinc-950 shadow-2xs transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5 group-hover:-translate-x-0.5 transition-transform" />
            <span>Back to website</span>
          </Link>
        </header>

        {/* Centered Refined Card with Animated Mascot Trio */}
        <main className="relative z-10 w-full max-w-[404px] mx-auto py-6 sm:py-8 my-auto">
          <div className={cn('w-full', isShaking && 'animate-shake')}>
            {/* Interactive Animated Mascot Trio */}
            <AdminMascotPets
              mood={mascotMood}
              lookX={mascotLookX}
              lookY={mascotLookY}
              burstKey={burstKey}
              statusText={mascotStatus}
            />

            {/* Crisp Minimal Elevated Card */}
            <div
              className={cn(
                'relative z-10 rounded-2xl bg-white border overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04),0_18px_42px_-18px_rgba(15,23,42,0.12)] transition-all duration-200',
                happyFlash
                  ? 'border-emerald-300 ring-[3px] ring-emerald-500/12'
                  : error
                  ? 'border-red-300 ring-[3px] ring-red-500/10'
                  : 'border-zinc-200/85'
              )}
            >
              {/* Clean Underline Step Tabs */}
              <div className="px-6 sm:px-7 pt-5 border-b border-zinc-100">
                {!isResetFlow ? (
                  <div className="grid grid-cols-3 gap-2">
                    {stepMeta.map((item, idx) => {
                      const isDone = idx < activeStepIndex;
                      const isActive = idx === activeStepIndex;
                      return (
                        <div
                          key={item.id}
                          className={cn(
                            'pb-3 flex items-center justify-center gap-1.5 border-b-2 text-[11.5px] font-semibold tracking-tight transition-colors whitespace-nowrap',
                            isActive
                              ? 'border-red-600 text-zinc-950'
                              : isDone
                              ? 'border-emerald-500/60 text-emerald-700'
                              : 'border-transparent text-zinc-400'
                          )}
                        >
                          {isDone ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600 stroke-[2.5] shrink-0" />
                          ) : (
                            <span
                              className={cn(
                                'w-1.5 h-1.5 rounded-full shrink-0',
                                isActive ? 'bg-red-600' : 'bg-zinc-300'
                              )}
                            />
                          )}
                          <span>{item.label}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="pb-3.5 flex items-center justify-between">
                    <span className="text-[11.5px] font-semibold text-red-600">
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
                      className="text-xs font-medium text-zinc-500 hover:text-zinc-950 transition-colors cursor-pointer"
                    >
                      ← Back to sign in
                    </button>
                  </div>
                )}
              </div>

              {/* Card Body */}
              <div className="px-6 sm:px-7 py-6">
                {/* Session Timeout Notice */}
                {logoutNotice && (
                  <div className="mb-4 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span className="flex-1 leading-relaxed">{logoutNotice}</span>
                    <button
                      type="button"
                      onClick={() => setLogoutNotice(null)}
                      aria-label="Dismiss notice"
                      className="text-amber-700 hover:text-amber-950 font-bold cursor-pointer"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* Lockout Banner */}
                {lockout.isLocked && (
                  <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-900 text-xs space-y-1">
                    <div className="flex items-center justify-between font-bold">
                      <span>Temporarily locked</span>
                      <span className="inline-flex items-center gap-1 font-mono text-red-700">
                        <Clock className="w-3.5 h-3.5" />
                        {formatSeconds(lockout.remainingSeconds)}
                      </span>
                    </div>
                    <p className="text-red-800/85 leading-relaxed">
                      Too many failed attempts. Please wait until the timer expires.
                    </p>
                  </div>
                )}

                {/* Inline Error Banner */}
                {error && (
                  <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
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
                  <h2 className="text-[22px] font-extrabold text-zinc-950 tracking-tight leading-tight">
                    Enter your passcode
                  </h2>
                  <p className="mt-1 text-[13px] text-zinc-500">
                    Type your 6-digit security code to unlock login.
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
                        <span className="text-xs font-semibold text-zinc-700">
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
                              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" /> Clear
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setMaskCode((prev) => !prev)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-600 hover:text-zinc-950 cursor-pointer"
                          >
                            {maskCode ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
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
              {/* STEP 2: ACCOUNT IDENTITY PILL + PASSWORD          */}
              {/* ================================================= */}
              {step === 'credentials' && (
                <div>
                  <h2 className="text-[22px] font-extrabold text-zinc-950 tracking-tight leading-tight">
                    Sign in to Admin
                  </h2>
                  <p className="mt-1 text-[13px] text-zinc-500">
                    Enter your password to receive your login OTP.
                  </p>

                  {/* Crisp Verified Account Identity Chip */}
                  <div className="mt-4 p-2.5 rounded-xl bg-zinc-50 border border-zinc-200/90 flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-full bg-zinc-950 text-white text-[11px] font-black tracking-tight flex items-center justify-center shrink-0">
                      BX
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-zinc-900 truncate">
                        {maskedAdminEmail}
                      </p>
                      <p className="text-[10.5px] font-medium text-emerald-700 inline-flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        Passcode verified
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleSendLoginOtp} className="mt-4 space-y-4">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="admin-password" className="text-xs font-semibold text-zinc-700">
                          Password
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setStep('reset-request');
                          }}
                          className="text-xs font-semibold text-red-600 hover:text-red-700 hover:underline underline-offset-4 cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      </div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-800 cursor-pointer p-0.5"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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
                  <h2 className="text-[22px] font-extrabold text-zinc-950 tracking-tight leading-tight">
                    Verify email OTP
                  </h2>
                  <p className="mt-1 text-[13px] text-zinc-500">
                    Code sent to{' '}
                    <span className="font-semibold text-zinc-900">{maskedAdminEmail}</span>
                  </p>

                  {devTestOtp && (
                    <div className="mt-3.5 px-3 py-2 rounded-lg bg-zinc-50 border border-zinc-200 flex items-center justify-between text-xs">
                      <span className="text-zinc-600">
                        Test OTP: <strong className="font-mono text-zinc-950">{devTestOtp}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setOtpDigits(devTestOtp.split(''));
                          handleVerifyLoginOtp(devTestOtp);
                        }}
                        className="font-semibold text-red-600 hover:text-red-700 hover:underline cursor-pointer"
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
                        <span className="text-xs font-semibold text-zinc-700">6-digit login OTP</span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const text = (await navigator.clipboard.readText()).replace(/\D/g, '').slice(0, 6);
                                if (text.length === 6) {
                                  setOtpDigits(text.split(''));
                                  setError(null);
                                  handleVerifyLoginOtp(text);
                                } else if (text.length > 0) {
                                  const next = [...EMPTY_SIX];
                                  text.split('').forEach((c, i) => { next[i] = c; });
                                  setOtpDigits(next);
                                  setError(null);
                                } else {
                                  triggerError('No 6-digit OTP found in clipboard.');
                                }
                              } catch {
                                triggerError('Clipboard access blocked. Paste directly into the first box.');
                              }
                            }}
                            disabled={submitting || lockout.isLocked}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 hover:text-red-700 disabled:opacity-50 cursor-pointer"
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
                              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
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
                        className="font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
                      >
                        ← Back
                      </button>

                      <button
                        type="button"
                        onClick={handleResendLoginOtp}
                        disabled={resendCooldown > 0 || submitting}
                        className="font-semibold text-red-600 hover:text-red-700 disabled:text-zinc-400 disabled:cursor-not-allowed cursor-pointer"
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
                  <h2 className="text-2xl sm:text-[26px] font-bold text-zinc-950 tracking-tight">
                    Reset password
                  </h2>
                  <p className="mt-1.5 text-sm text-zinc-500 leading-relaxed">
                    We will send a 6-digit recovery OTP to your admin account.
                  </p>

                  <form onSubmit={handleSendResetOtp} className="mt-6 space-y-4">
                    <div>
                      <label htmlFor="reset-admin-email" className="block text-xs font-semibold text-zinc-700 mb-1.5">
                        Admin account
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="reset-admin-email"
                          type="text"
                          value={maskedAdminEmail}
                          readOnly
                          tabIndex={-1}
                          className="w-full h-11 pl-10 pr-10 rounded-md border border-zinc-200 bg-zinc-50 text-sm font-medium text-zinc-700 outline-none cursor-default select-none"
                        />
                        <Lock className="w-3.5 h-3.5 text-zinc-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                  <h2 className="text-2xl sm:text-[26px] font-bold text-zinc-950 tracking-tight">
                    Set new password
                  </h2>
                  <p className="mt-1.5 text-sm text-zinc-500 leading-relaxed">
                    Enter the OTP sent to{' '}
                    <span className="font-semibold text-zinc-900">{maskedAdminEmail}</span> and choose a new password.
                  </p>

                  {devTestOtp && (
                    <div className="mt-4 px-3 py-2.5 rounded-md bg-zinc-50 border border-zinc-200 flex items-center justify-between text-xs">
                      <span className="text-zinc-600">
                        Test OTP: <strong className="font-mono text-zinc-950">{devTestOtp}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => setOtpDigits(devTestOtp.split(''))}
                        className="font-semibold text-red-600 hover:text-red-700 hover:underline cursor-pointer"
                      >
                        Auto-fill OTP
                      </button>
                    </div>
                  )}

                  <form onSubmit={handleConfirmResetPassword} className="mt-6 space-y-4">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-zinc-700">6-digit reset OTP</span>
                        <button
                          type="button"
                          onClick={() => handleSendResetOtp()}
                          disabled={resendCooldown > 0 || submitting}
                          className="text-xs font-semibold text-red-600 hover:underline disabled:opacity-50 cursor-pointer"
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
                        <label className="text-xs font-semibold text-zinc-700">
                          New password
                        </label>
                        {strength.label && (
                          <span className="text-[11px] font-semibold text-zinc-500">
                            {strength.label}
                          </span>
                        )}
                      </div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-800 cursor-pointer p-0.5"
                        >
                          {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {newPassword && (
                        <div className="mt-2 grid grid-cols-3 gap-1">
                          {[1, 2, 3].map((bar) => (
                            <span
                              key={bar}
                              className={cn(
                                'h-1 rounded-full transition-colors',
                                bar <= strength.score ? strength.color : 'bg-zinc-200'
                              )}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
                        Confirm password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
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
                      disabled={submitting || otpDigits.some((d) => !d) || !newPassword || !confirmPassword}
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

            {/* Subtle External Security Note */}
            <p className="mt-4 flex items-center justify-center gap-1.5 text-[11px] font-medium text-zinc-400">
              <Lock className="w-3 h-3 text-zinc-400 shrink-0" />
              <span>Encrypted 3-step access · 5 attempts / 5m lock</span>
            </p>
          </div>
        </main>

        {/* Quiet Footer */}
        <footer className="relative z-10 w-full pb-6 text-center text-[11px] text-zinc-400">
          © 2026 BIG X SPORTS 360
        </footer>
      </div>
    </div>
  );
}
