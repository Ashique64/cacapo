import crypto from "crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const FIREBASE_PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "cacapo-a7070";
const GOOGLE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let cachedCerts = null;
let cachedCertsExpiresAt = 0;

async function getGooglePublicCerts() {
  if (cachedCerts && Date.now() < cachedCertsExpiresAt) {
    return cachedCerts;
  }

  const res = await fetch(GOOGLE_CERTS_URL, { cache: "no-store" });
  if (!res.ok) {
    throw new Error("Failed to fetch Google public certificates");
  }

  const cacheControl = res.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 3600;

  cachedCerts = await res.json();
  cachedCertsExpiresAt = Date.now() + maxAgeSec * 1000;
  return cachedCerts;
}

function decodeBase64Url(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(padded, "base64");
}

async function verifyFirebaseIdToken(idToken) {
  const parts = String(idToken).split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid Firebase ID token format");
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString("utf8"));
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString("utf8"));

  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported Firebase token algorithm");
  }

  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error("Unknown Firebase token signing key");
  }

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const isValidSignature = verifier.verify(certPem, decodeBase64Url(signatureB64));
  if (!isValidSignature) {
    throw new Error("Invalid Firebase token signature");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error("Firebase token has expired");
  }
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error("Firebase token audience mismatch");
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error("Firebase token issuer mismatch");
  }
  if (!payload.sub) {
    throw new Error("Firebase token missing subject");
  }

  return payload;
}

/**
 * POST /api/auth/firebase-sync
 * Verifies a Firebase ID Token using Google's public x509 certs,
 * ensures a matching Supabase Auth user exists, and returns a real Supabase session.
 */
export async function POST(request) {
  try {
    const { idToken } = await request.json();
    if (!idToken) {
      return NextResponse.json({ error: "Missing Firebase idToken" }, { status: 400 });
    }

    const decoded = await verifyFirebaseIdToken(idToken);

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
        firebase_uid: decoded.sub,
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
