import { getFirebaseAdminAuth } from './firebase.js';
import type { VerifiableOAuthUser } from './auth.js';

export interface FirebaseDecodedTokenLike {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

export type VerifyFirebaseIdTokenFn = (idToken: string) => Promise<FirebaseDecodedTokenLike>;

export async function verifyFirebaseIdTokenDefault(
  idToken: string,
): Promise<FirebaseDecodedTokenLike> {
  const decoded = await getFirebaseAdminAuth().verifyIdToken(idToken, true);
  return {
    uid: decoded.uid,
    email: decoded.email,
    email_verified: decoded.email_verified,
    name: decoded.name,
    picture: decoded.picture,
  };
}

export function decodedTokenToVerifiableUser(
  decoded: FirebaseDecodedTokenLike,
): VerifiableOAuthUser {
  return {
    id: decoded.uid,
    email: decoded.email,
    email_confirmed_at: decoded.email_verified ? new Date(0).toISOString() : undefined,
    user_metadata: {
      email_verified: decoded.email_verified === true,
      full_name: decoded.name,
      name: decoded.name,
      avatar_url: decoded.picture,
      picture: decoded.picture,
    },
  };
}
