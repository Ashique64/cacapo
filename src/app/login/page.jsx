"use client";

import { Suspense, useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, X, Eye, EyeOff, Mail } from "lucide-react";
import { useAuthStore } from "@/store/useAuthStore";
import Link from "next/link";
import Navbar from "@/components/layout/Header/Navbar";
import SmoothScroll from "@/components/providers/SmoothScroll";
import { supabase } from "@/lib/supabase";

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectUrl = searchParams.get("redirect") || "/";
  const closeDestination = (redirectUrl.startsWith("/checkout") || redirectUrl.startsWith("/account"))
    ? "/"
    : redirectUrl;

  const user = useAuthStore((state) => state.user);
  const loading = useAuthStore((state) => state.loading);
  const signIn = useAuthStore((state) => state.signIn);
  const signUp = useAuthStore((state) => state.signUp);
  const signInWithGoogle = useAuthStore((state) => state.signInWithGoogle);
  const completeGoogleRedirect = useAuthStore((state) => state.completeGoogleRedirect);

  const tabParam = searchParams.get("tab");
  const urlError = searchParams.get("error");
  const urlMessage = searchParams.get("message");

  const [authTab, setAuthTab] = useState(
    tabParam === "signup" ? "signup" : tabParam === "forgot" ? "forgot" : "signin"
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState(urlError ? decodeURIComponent(urlError) : null);
  const [successMessage, setSuccessMessage] = useState(urlMessage ? decodeURIComponent(urlMessage) : null);
  const [verificationSent, setVerificationSent] = useState(false);

  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutTime, setLockoutTime] = useState(0);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const storedLockout = localStorage.getItem("login_lockout_until");
      if (storedLockout) {
        const remaining = Math.ceil((parseInt(storedLockout) - Date.now()) / 1000);
        if (remaining > 0) {
          setLockoutTime(remaining);
          setError(`Too many failed attempts. Locked out. Try again in ${remaining}s.`);
        } else {
          localStorage.removeItem("login_lockout_until");
        }
      }
    }
  }, []);

  useEffect(() => {
    if (lockoutTime <= 0) return;
    const timer = setInterval(() => {
      setLockoutTime((prev) => {
        if (prev <= 1) {
          localStorage.removeItem("login_lockout_until");
          setFailedAttempts(0);
          setError(null);
          return 0;
        }
        setError(`Too many failed attempts. Locked out. Try again in ${prev - 1}s.`);
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutTime]);

  useEffect(() => {
    completeGoogleRedirect().then(({ error: redirErr }) => {
      if (redirErr) {
        setError(redirErr.message || "Google sign-in failed.");
      }
    });
  }, [completeGoogleRedirect]);

  const handleGoogleLogin = async () => {
    setError(null);
    setGoogleLoading(true);
    try {
      const { error: googleErr } = await signInWithGoogle();
      if (googleErr) {
        setError(googleErr.message || "Google sign-in failed. Please try again.");
      }
    } catch (err) {
      setError(err.message || "Google sign-in failed.");
    } finally {
      setGoogleLoading(false);
    }
  };

  // If user is already logged in, redirect away
  useEffect(() => {
    const handleRedirect = async () => {
      if (user && !loading) {
        try {
          const { data: isAdmin } = await supabase
            .from("admin_users")
            .select("role")
            .eq("id", user.id)
            .maybeSingle();

          if (isAdmin) {
            router.push("/admin");
          } else {
            router.push(redirectUrl);
          }
        } catch (e) {
          router.push(redirectUrl);
        }
      }
    };
    handleRedirect();
  }, [user, loading, redirectUrl, router]);


  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    if (lockoutTime > 0) {
      setError(`Too many failed attempts. Locked out. Try again in ${lockoutTime}s.`);
      return;
    }

    // Forgot password flow
    if (authTab === "forgot") {
      if (!email.trim()) {
        setError("Email Address is required");
        return;
      }
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email.trim())) {
        setError("Please enter a valid email address");
        return;
      }

      setSubmitting(true);
      try {
        // Step 1: Check if an account exists with this email address
        const checkRes = await fetch("/api/auth/check-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim() }),
        });
        const checkData = await checkRes.json();

        if (!checkData.exists) {
          setError("No account found with this email address. Please check the email or create a new account.");
          setSubmitting(false);
          return;
        }

        // Step 2: Account exists — send the password reset link
        const siteUrl = typeof window !== "undefined" && window.location.origin.includes("localhost")
          ? window.location.origin
          : "https://cacapo.vercel.app";
        const resetRedirect = `${siteUrl}/reset-password`;

        const { error: resetErr } = await useAuthStore.getState().resetPasswordForEmail(email.trim(), resetRedirect);
        if (resetErr) throw resetErr;
        setVerificationSent(true);
      } catch (err) {
        setError(err.message || "Failed to send reset link.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Sign In / Sign Up flows
    // Basic presence validation
    if (!email.trim() || !password.trim()) {
      setError("Email and Password are required");
      return;
    }

    // Email format validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      setError("Please enter a valid email address");
      return;
    }

    // Password length validation
    if (password.length < 6) {
      setError("Password must be at least 6 characters");
      return;
    }

    // Registration validation checks
    if (authTab === "signup") {
      if (!fullName.trim()) {
        setError("Full Name is required");
        return;
      }
    }

    setSubmitting(true);

    try {
      if (authTab === "signin") {
        const { error: signInErr } = await signIn(email, password);
        if (signInErr) throw signInErr;

        // Perform admin check to determine redirect destination
        const sessionUser = useAuthStore.getState().user;
        if (sessionUser) {
          const { data: isAdmin } = await supabase
            .from("admin_users")
            .select("role")
            .eq("id", sessionUser.id)
            .maybeSingle();

          if (isAdmin) {
            router.push("/admin");
            return;
          }
        }
      } else {
        // Check if an account already exists with this email address
        const checkRes = await fetch("/api/auth/check-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim() }),
        });
        const checkData = await checkRes.json();

        if (checkData.exists) {
          setError("An account with this email address already exists. Please sign in instead.");
          setSubmitting(false);
          return;
        }

        const siteUrl = window.location.origin.includes("localhost")
          ? "https://cacapo.vercel.app"
          : window.location.origin;
        const emailRedirectTo = `${siteUrl}/login`;

        const { data, error: signUpErr } = await signUp(
          email, 
          password, 
          {
            full_name: fullName.trim()
          },
          emailRedirectTo
        );
        if (signUpErr) throw signUpErr;

        // Supabase returns an empty identities array if user already exists
        if (data?.user?.identities && data.user.identities.length === 0) {
          setError("An account with this email address already exists. Please sign in instead.");
          setSubmitting(false);
          return;
        }

        if (data && !data.session) {
          setVerificationSent(true);
          setSubmitting(false);
          return;
        }
      }
      router.push(redirectUrl);
    } catch (err) {
      if (authTab === "signin") {
        const nextAttempts = failedAttempts + 1;
        setFailedAttempts(nextAttempts);
        if (nextAttempts >= 5) {
          const lockoutUntil = Date.now() + 60 * 1000;
          localStorage.setItem("login_lockout_until", lockoutUntil.toString());
          setLockoutTime(60);
          setError("Too many failed attempts. You have been locked out for 60 seconds.");
        } else {
          setError(err.message || "Authentication failed. Please verify credentials.");
        }
      } else {
        setError(err.message || "Authentication failed. Please verify credentials.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center text-foreground px-4 md:px-8 py-16 md:py-24 font-sans select-none">
      <style>{`
        .custom-input {
          background-color: #ffffff;
          border: 1px solid #e5e0d8;
          color: #1a1a1a;
          padding: 0.75rem 1rem;
          width: 100%;
          outline: none;
          transition: all 0.3s ease;
          border-radius: 0px;
        }
        .custom-input::placeholder {
          color: #9ca3af;
        }
        .custom-input:focus {
          border-color: #FF4D4D;
          box-shadow: 0 0 8px rgba(255, 77, 77, 0.12);
        }
        .custom-input:disabled {
          background-color: #f9f8f6;
          color: #9ca3af;
        }
      `}</style>
      <div className="relative z-50 w-full max-w-md border border-card-border bg-white p-8 space-y-6 shadow-[0_8px_40px_rgba(0,0,0,0.08)]">
        
        {/* Close Button */}
        <Link
          href={closeDestination}
          className="absolute top-4 right-4 text-muted-text hover:text-foreground transition-colors flex items-center justify-center p-1"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </Link>

        {/* Header */}
        <div className="text-center space-y-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-muted-text">
            CACAPO
          </span>
          <h1 className="text-xl font-bold uppercase tracking-[0.15em] text-foreground">
            {verificationSent 
              ? (authTab === "forgot" ? "RESET LINK SENT" : "VERIFY EMAIL")
              : (authTab === "signin" 
                ? "SIGN IN" 
                : authTab === "signup" 
                  ? "SIGN UP" 
                  : "FORGOT PASSWORD")}
          </h1>
          <p className="text-[11px] text-muted-text font-medium uppercase tracking-widest">
            {verificationSent 
              ? (authTab === "forgot" ? "Please check your inbox to proceed." : "Confirm your email address to activate your account.")
              : (authTab === "forgot"
                ? "Enter your email to receive a password reset link."
                : "Sign in or create an account to finalize your order details securely.")}
          </p>
        </div>

        {verificationSent ? (
          <div className="space-y-6 py-4 text-center">
            <div className="flex justify-center">
              <div className="relative flex items-center justify-center w-16 h-16 rounded-full bg-[#f9f8f6] border border-card-border">
                <Mail className="w-6 h-6 text-accent animate-pulse" />
                <div className="absolute inset-0 rounded-full border border-accent/20 animate-ping" />
              </div>
            </div>
            
            <div className="space-y-2">
              <p className="text-xs text-muted-text leading-relaxed">
                {authTab === "forgot" ? "We've sent a password reset link to:" : "We've sent a verification link to:"}
              </p>
              <p className="text-sm font-bold text-foreground tracking-wider break-all">
                {email}
              </p>
              <p className="text-xs text-muted-text leading-relaxed pt-2">
                {authTab === "forgot"
                  ? "Please check your inbox (and spam folder) and click the link to reset your password."
                  : "Please check your inbox (and spam folder) and click the link to activate your account."}
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setVerificationSent(false);
                setAuthTab("signin");
                setPassword("");
                setError(null);
              }}
              className="w-full py-3.5 bg-foreground hover:bg-accent text-background text-xs font-bold tracking-widest uppercase transition-all duration-300 rounded-none border border-foreground hover:border-accent"
            >
              BACK TO SIGN IN
            </button>
          </div>
        ) : (
          <>
            {/* Tab Selector */}
            {authTab !== "forgot" && (
              <div className="flex border-b border-card-border text-xs font-bold tracking-widest font-sans">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab("signin");
                    setError(null);
                    setPassword("");
                    setShowPassword(false);
                  }}
                  className={`w-1/2 py-3 text-center uppercase border-b transition-all duration-300 ${
                    authTab === "signin" 
                      ? "border-accent text-foreground" 
                      : "border-transparent text-muted-text hover:text-foreground"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab("signup");
                    setError(null);
                    setPassword("");
                    setShowPassword(false);
                  }}
                  className={`w-1/2 py-3 text-center uppercase border-b transition-all duration-300 ${
                    authTab === "signup" 
                      ? "border-accent text-foreground" 
                      : "border-transparent text-muted-text hover:text-foreground"
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            {/* 1-Tap Google Sign-In */}
            {authTab !== "forgot" && (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={googleLoading || submitting}
                  className="w-full py-3 px-4 border border-card-border bg-white hover:bg-[#f9f8f6] hover:border-foreground text-foreground text-xs font-bold tracking-widest uppercase transition-all duration-200 flex items-center justify-center gap-3 rounded-none cursor-pointer disabled:opacity-50 shadow-xs"
                >
                  {googleLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin text-accent" />
                  ) : (
                    <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                    </svg>
                  )}
                  <span>{googleLoading ? "Connecting..." : "Continue with Google"}</span>
                </button>

                <div className="flex items-center gap-3">
                  <div className="h-px flex-1 bg-card-border" />
                  <span className="text-[10px] font-bold uppercase tracking-widest text-muted-text">
                    OR
                  </span>
                  <div className="h-px flex-1 bg-card-border" />
                </div>
              </div>
            )}

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div className="p-3 border border-accent/20 bg-accent/5 text-accent text-xs tracking-wider leading-relaxed text-center font-medium">
                  {error}
                </div>
              )}

              {successMessage && (
                <div className="p-3 border border-green-500/20 bg-green-50 text-green-600 text-xs tracking-wider leading-relaxed text-center font-medium">
                  {successMessage}
                </div>
              )}

              {authTab === "signup" && (
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-text">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="custom-input text-xs tracking-wider py-2.5 px-3"
                    placeholder="e.g. Jane Doe"
                  />
                </div>
              )}

              {/* Email field */}
              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-text">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="custom-input text-xs tracking-wider py-2.5 px-3 disabled:opacity-50"
                  placeholder="e.g. customer@cacapo.com"
                  disabled={submitting || lockoutTime > 0}
                  suppressHydrationWarning
                />
              </div>

              {/* Password field */}
              {authTab !== "forgot" && (
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-muted-text">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="custom-input text-xs tracking-wider py-2.5 px-3 pr-10 disabled:opacity-50"
                      disabled={submitting || lockoutTime > 0}
                      placeholder="Minimum 6 characters"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-text hover:text-foreground transition-colors p-1 bg-transparent border-none"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {authTab === "signin" && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setAuthTab("forgot");
                          setError(null);
                          setPassword("");
                        }}
                        className="text-[10px] font-bold uppercase tracking-widest text-accent hover:text-foreground transition-colors p-0 bg-transparent border-none cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || lockoutTime > 0}
                className="w-full py-3.5 bg-foreground hover:bg-accent text-background text-xs font-bold tracking-widest uppercase transition-all duration-300 flex items-center justify-center gap-2 rounded-none border border-foreground hover:border-accent disabled:bg-[#f9f8f6] disabled:text-muted-text disabled:border-card-border disabled:cursor-not-allowed cursor-pointer"
              >
                {lockoutTime > 0 ? (
                  `LOCKED OUT (${lockoutTime}S)`
                ) : submitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> PROCESSING...
                  </>
                ) : (
                  authTab === "signin" 
                    ? "SIGN IN" 
                    : authTab === "signup" 
                      ? "CREATE ACCOUNT" 
                      : "SEND RESET LINK"
                )}
              </button>

              {authTab === "forgot" && (
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab("signin");
                    setError(null);
                    setPassword("");
                  }}
                  className="w-full py-3 border border-card-border hover:border-accent text-muted-text hover:text-foreground text-[10px] font-bold tracking-widest uppercase transition-all duration-300 rounded-none flex items-center justify-center gap-2 cursor-pointer bg-transparent"
                >
                  BACK TO SIGN IN
                </button>
              )}
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <SmoothScroll>
      <Navbar />
      <Suspense fallback={
        <div className="min-h-screen bg-background flex items-center justify-center text-foreground">
          <Loader2 className="w-8 h-8 animate-spin text-accent" />
        </div>
      }>
        <LoginContent />
      </Suspense>
    </SmoothScroll>
  );
}
