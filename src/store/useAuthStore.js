import { create } from "zustand";
import { supabase } from "@/lib/supabase";
import { signInWithGoogleFirebase, consumeGoogleRedirectResult } from "@/lib/firebase";

async function syncFirebaseTokenToSupabase(idToken) {
  const res = await fetch("/api/auth/firebase-sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload.session) {
    throw new Error(payload.error || "Failed to sync Google account");
  }

  const { data, error } = await supabase.auth.setSession({
    access_token: payload.session.access_token,
    refresh_token: payload.session.refresh_token,
  });
  if (error) throw error;
  return data;
}

export const useAuthStore = create((set, get) => ({
  user: null,
  session: null,
  loading: true,

  initialize: () => {
    set({ loading: true });
    
    // Get initial session and verify user still exists on server (catches admin deletions)
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session) {
        const { data: userData, error: userErr } = await supabase.auth.getUser();
        if (userErr || !userData?.user) {
          await supabase.auth.signOut().catch(() => {});
          set({ session: null, user: null, loading: false });
          if (typeof window !== "undefined") {
            document.cookie = `sb-access-token=; path=/; max-age=0; SameSite=Lax; Secure`;
          }
          return;
        }
        set({ session, user: userData.user, loading: false });
        if (typeof window !== "undefined") {
          document.cookie = `sb-access-token=${session.access_token}; path=/; max-age=${3600 * 24 * 7}; SameSite=Lax; Secure`;
        }
      } else {
        set({ session: null, user: null, loading: false });
        if (typeof window !== "undefined") {
          document.cookie = `sb-access-token=; path=/; max-age=0; SameSite=Lax; Secure`;
        }
      }
    });

    // Listen to changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      set({ session, user: session?.user ?? null, loading: false });
      if (typeof window !== "undefined") {
        if (session) {
          document.cookie = `sb-access-token=${session.access_token}; path=/; max-age=${3600 * 24 * 7}; SameSite=Lax; Secure`;
        } else {
          document.cookie = `sb-access-token=; path=/; max-age=0; SameSite=Lax; Secure`;
        }
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  },

  signUp: async (email, password, metadata, emailRedirectTo) => {
    set({ loading: true });
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: metadata,
        emailRedirectTo,
      },
    });
    set({ loading: false });
    return { data, error };
  },

  signIn: async (email, password) => {
    set({ loading: true });
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    set({ loading: false });
    return { data, error };
  },

  signInWithGoogle: async () => {
    set({ loading: true });
    try {
      const result = await signInWithGoogleFirebase();
      if (result?.cancelled) {
        set({ loading: false });
        return { cancelled: true, error: null };
      }
      if (result?.redirected) {
        return { redirected: true, error: null };
      }
      const data = await syncFirebaseTokenToSupabase(result.idToken);
      set({ session: data.session, user: data.user ?? data.session?.user ?? null, loading: false });
      return { data, error: null };
    } catch (error) {
      set({ loading: false });
      return { data: null, error };
    }
  },

  completeGoogleRedirect: async () => {
    try {
      const result = await consumeGoogleRedirectResult();
      if (!result?.idToken) return { data: null, error: null };
      set({ loading: true });
      const data = await syncFirebaseTokenToSupabase(result.idToken);
      set({ session: data.session, user: data.user ?? data.session?.user ?? null, loading: false });
      return { data, error: null };
    } catch (error) {
      set({ loading: false });
      return { data: null, error };
    }
  },

  signOut: async () => {
    set({ loading: true });
    const { error } = await supabase.auth.signOut();
    set({ user: null, session: null, loading: false });
    return { error };
  },

  resetPasswordForEmail: async (email, redirectTo) => {
    set({ loading: true });
    const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo,
    });
    set({ loading: false });
    return { data, error };
  },

  updatePassword: async (newPassword) => {
    set({ loading: true });
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
    });
    set({ loading: false });
    return { data, error };
  },
}));

// Auto-initialize on client side
if (typeof window !== "undefined") {
  useAuthStore.getState().initialize();
}

