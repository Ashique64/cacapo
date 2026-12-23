import { NextResponse } from "next/server";
import { getApps, initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { createClient } from "@supabase/supabase-js";

function getFirebaseAdminApp() {
  const existingApps = getApps();
  if (existingApps.length > 0) return existingApps[0];

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (serviceAccountJson) {
    const parsed = JSON.parse(serviceAccountJson);
    return initializeApp({
      credential: cert(parsed),
    });
  }

  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(
      "Missing Firebase Admin credentials (FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY)."
    );
  }

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
}

/**
 * POST /api/auth/firebase-sync
 * Verifies a Firebase ID Token, ensures a matching Supabase Auth user exists,
 * and returns a real Supabase session ({ access_token, refresh_token }).
 */
export async function POST(request) {
  try {
    const { idToken } = await request.json();
    if (!idToken) {
      return NextResponse.json({ error: "Missing Firebase idToken" }, { status: 400 });
    }

    const fbApp = getFirebaseAdminApp();
    const decoded = await getAuth(fbApp).verifyIdToken(idToken);

    const email = decoded.email?.toLowerCase()?.trim();
    if (!email) {
      return NextResponse.json(
        { error: "Google account did not return an email address" },
        { status: 400 }
      );
    }

    const fullName = decoded.name || email.split("@")[0];
    const avatarUrl = decoded.picture || null;

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    const adminSupabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Ensure user exists in Supabase Auth (ignore error if already exists)
    const { error: createErr } = await adminSupabase.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        avatar_url: avatarUrl,
        firebase_uid: decoded.uid,
        provider: "google",
      },
    });

    if (
      createErr &&
      !createErr.message?.toLowerCase().includes("already") &&
      !createErr.message?.toLowerCase().includes("registered")
    ) {
      console.warn("[firebase-sync] createUser warning:", createErr.message);
    }

    // Generate a magiclink token for the user and exchange it for a real Supabase session
    const { data: linkData, error: linkErr } = await adminSupabase.auth.admin.generateLink({
      type: "magiclink",
      email,
    });

    if (linkErr || !linkData?.properties?.hashed_token) {
      throw new Error(linkErr?.message || "Failed to generate Supabase session link");
    }

    const anonSupabase = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: sessionData, error: verifyErr } = await anonSupabase.auth.verifyOtp({
      token_hash: linkData.properties.hashed_token,
      type: "magiclink",
    });

    if (verifyErr || !sessionData?.session) {
      throw new Error(verifyErr?.message || "Failed to establish Supabase session");
    }

    return NextResponse.json({
      session: {
        access_token: sessionData.session.access_token,
        refresh_token: sessionData.session.refresh_token,
      },
      user: sessionData.user,
    });
  } catch (err) {
    console.error("[/api/auth/firebase-sync] Error:", err);
    return NextResponse.json(
      { error: err.message || "Google authentication sync failed" },
      { status: 500 }
    );
  }
}
