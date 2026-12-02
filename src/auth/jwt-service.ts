import { randomBytes } from 'node:crypto';
import { jwtVerify, JWTPayload, SignJWT } from 'jose';

export const EXPECTED_ISSUER = 'parcelhub-auth-local';
export const EXPECTED_AUDIENCE = 'parcelhub-api';
export const ALLOWED_ALGORITHM = 'HS256' as const;

export type UserRole = 'customer' | 'operator';

export interface ParcelHubTokenClaims extends JWTPayload {
  sub: string;
  role: UserRole;
}

export class LocalJwtService {
  private readonly keyBytes: Uint8Array;

  constructor(secretFromEnv?: string) {
    const raw = secretFromEnv && secretFromEnv.trim().length >= 32
      ? secretFromEnv.trim()
      : randomBytes(32).toString('base64url');
    this.keyBytes = new TextEncoder().encode(raw);
  }

  async issueToken(params: {
    sub: string;
    role: UserRole;
    issuer?: string;
    audience?: string;
    expiresIn?: string;
  }): Promise<string> {
    return new SignJWT({ role: params.role })
      .setProtectedHeader({ alg: ALLOWED_ALGORITHM })
      .setSubject(params.sub)
      .setIssuer(params.issuer ?? EXPECTED_ISSUER)
      .setAudience(params.audience ?? EXPECTED_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(params.expiresIn ?? '1h')
      .sign(this.keyBytes);
  }

  async verifyToken(token: string): Promise<ParcelHubTokenClaims> {
    const { payload } = await jwtVerify(token, this.keyBytes, {
      algorithms: [ALLOWED_ALGORITHM],
      issuer: EXPECTED_ISSUER,
      audience: EXPECTED_AUDIENCE,
    });

    if (typeof payload.sub !== 'string' || !payload.sub) {
      throw new Error('Missing sub claim');
    }
    if (payload.role !== 'customer' && payload.role !== 'operator') {
      throw new Error('Invalid role claim');
    }

    return payload as ParcelHubTokenClaims;
  }
}
