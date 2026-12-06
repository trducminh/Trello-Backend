import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { signAccessToken, verifyAccessToken } from '../src/lib/jwt.js';
import { dummyVerify, hashPassword, verifyPassword } from '../src/lib/password.js';

const secret = process.env.JWT_SECRET!;
const user = { id: '11111111-1111-4111-8111-111111111111', tokenVersion: 3, systemRole: 'USER' };

const expectCode = (fn: () => unknown, code: string) => {
  try {
    fn();
  } catch (err) {
    expect((err as { code: string }).code).toBe(code);
    return;
  }
  throw new Error('expected to throw');
};

describe('jwt', () => {
  it('signs and verifies with iss/aud/sub/jti/tv', () => {
    const { token, jti } = signAccessToken(user);
    const claims = verifyAccessToken(token);
    expect(claims.sub).toBe(user.id);
    expect(claims.jti).toBe(jti);
    expect(claims.tv).toBe(3);
    const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString());
    expect(header.alg).toBe('HS256');
  });

  it('maps expiry to TOKEN_EXPIRED', () => {
    const token = jwt.sign({ tv: 0 }, secret, {
      algorithm: 'HS256',
      subject: user.id,
      jwtid: 'x',
      issuer: 'taskboard-api',
      audience: 'taskboard-web',
      expiresIn: -120,
    });
    expectCode(() => verifyAccessToken(token), 'TOKEN_EXPIRED');
  });

  it('rejects a different algorithm', () => {
    const token = jwt.sign({ tv: 0 }, secret, {
      algorithm: 'HS512',
      subject: user.id,
      jwtid: 'x',
      issuer: 'taskboard-api',
      audience: 'taskboard-web',
      expiresIn: 60,
    });
    expectCode(() => verifyAccessToken(token), 'TOKEN_INVALID');
  });

  it('rejects alg none', () => {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: user.id, jti: 'x', tv: 0, iss: 'taskboard-api', aud: 'taskboard-web', exp: now + 60 })}.`;
    expectCode(() => verifyAccessToken(token), 'TOKEN_INVALID');
  });

  it('rejects wrong audience, wrong secret and garbage', () => {
    const wrongAud = jwt.sign({ tv: 0 }, secret, { algorithm: 'HS256', subject: user.id, jwtid: 'x', issuer: 'taskboard-api', audience: 'other', expiresIn: 60 });
    expectCode(() => verifyAccessToken(wrongAud), 'TOKEN_INVALID');
    const wrongKey = jwt.sign({ tv: 0 }, 'another-secret-another-secret-123', { algorithm: 'HS256', subject: user.id, jwtid: 'x', issuer: 'taskboard-api', audience: 'taskboard-web', expiresIn: 60 });
    expectCode(() => verifyAccessToken(wrongKey), 'TOKEN_INVALID');
    expectCode(() => verifyAccessToken('not.a.jwt'), 'TOKEN_INVALID');
  });

  it('rejects tokens without tv claim', () => {
    const token = jwt.sign({}, secret, { algorithm: 'HS256', subject: user.id, jwtid: 'x', issuer: 'taskboard-api', audience: 'taskboard-web', expiresIn: 60 });
    expectCode(() => verifyAccessToken(token), 'TOKEN_INVALID');
  });
});

describe('password', () => {
  it('hashes with argon2id and verifies', async () => {
    const h = await hashPassword('Secret@123');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(h, 'Secret@123')).toBe(true);
    expect(await verifyPassword(h, 'wrong')).toBe(false);
  });

  it('returns false for a malformed hash and dummy verify never succeeds', async () => {
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
    expect(await dummyVerify('anything')).toBe(false);
  });
});
