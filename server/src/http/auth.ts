import bcrypt from 'bcryptjs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { GameError } from '../engine/types';
import { DuplicateLoginError, type UserRepository } from '../repo/interfaces';
import { asyncHandler } from './async';

/** bcrypt cost factor (2^10 rounds). */
export const BCRYPT_COST = 10;
/** Token lifetime when none is given (balance.json `http.tokenTtlHours` in the server): 7 days. */
export const DEFAULT_TOKEN_TTL_HOURS = 168;
/** The only signing algorithm accepted (a token in any other, `none` included, is refused). */
const ALGORITHM = 'HS256';
/** bcrypt reads at most 72 bytes: a longer password would be cut silently, so it is refused instead. */
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MIN_LENGTH = 8;

const login = z
  .string()
  .trim()
  .min(3)
  .max(20)
  .regex(/^[\p{L}\p{N}_.-]+$/u);
/** At most 72 bytes in UTF-8 (a Cyrillic letter takes 2), whatever the number of characters. */
const passwordBytes = (p: string) => Buffer.byteLength(p, 'utf8') <= PASSWORD_MAX_BYTES;

/** Rules for a new account (also checked for the dev test user from the environment). */
export const credentials = z.object({
  login,
  password: z.string().min(PASSWORD_MIN_LENGTH).refine(passwordBytes),
});

/** Signing in: accounts made under the older 6-character rule must still get in, so only the upper bound holds. */
const signIn = z.object({ login, password: z.string().min(1).refine(passwordBytes) });

/** What a token carries (iat and exp are checked by jsonwebtoken itself). */
const tokenPayload = z.object({ sub: z.number().int().positive(), login: z.string().min(1).max(64) });
type TokenPayload = z.infer<typeof tokenPayload>;

export interface AuthedRequest extends Request {
  userId: number;
  userLogin: string;
}

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly secret: string,
    private readonly ttlHours: number = DEFAULT_TOKEN_TTL_HOURS,
  ) {}

  private token(id: number, login: string): string {
    return jwt.sign({ sub: id, login } satisfies TokenPayload, this.secret, { algorithm: ALGORITHM, expiresIn: `${this.ttlHours}h` });
  }

  /** Only the token and the login go back: the password hash never leaves the server. */
  async register(input: unknown): Promise<{ token: string; login: string }> {
    const parsed = credentials.safeParse(input);
    if (!parsed.success) throw new GameError('invalid_credentials_format', {}, 400);
    const { login, password } = parsed.data;
    if (await this.users.findByLogin(login)) throw new GameError('login_taken', {}, 409);
    try {
      const user = await this.users.create(login, await bcrypt.hash(password, BCRYPT_COST));
      return { token: this.token(user.id, user.login), login: user.login };
    } catch (e) {
      // Two registrations of one login at the same moment: the database's unique index decides.
      if (e instanceof DuplicateLoginError) throw new GameError('login_taken', {}, 409);
      throw e;
    }
  }

  async login(input: unknown): Promise<{ token: string; login: string }> {
    const parsed = signIn.safeParse(input);
    if (!parsed.success) throw new GameError('bad_login', {}, 401);
    const user = await this.users.findByLogin(parsed.data.login);
    if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) throw new GameError('bad_login', {}, 401);
    return { token: this.token(user.id, user.login), login: user.login };
  }

  async verify(token: string): Promise<TokenPayload> {
    let decoded: unknown;
    try {
      decoded = jwt.verify(token, this.secret, { algorithms: [ALGORITHM] });
    } catch {
      throw new GameError('unauthorized', {}, 401);
    }
    // A valid signature is not enough: the claims must have the expected shape, and the account must still exist.
    const payload = tokenPayload.safeParse(decoded);
    if (!payload.success) throw new GameError('unauthorized', {}, 401);
    if (!(await this.users.findById(payload.data.sub))) throw new GameError('unauthorized', {}, 401);
    return payload.data;
  }

  /** Express middleware: requires `Authorization: Bearer <token>`. */
  middleware = (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return next(new GameError('unauthorized', {}, 401));
    this.verify(token).then((payload) => {
      (req as AuthedRequest).userId = payload.sub;
      (req as AuthedRequest).userLogin = payload.login;
      next();
    }, next);
  };
}

export function authRouter(auth: AuthService): Router {
  const router = Router();
  router.post(
    '/register',
    asyncHandler(async (req, res) => {
      res.status(201).json(await auth.register(req.body));
    }),
  );
  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      res.json(await auth.login(req.body));
    }),
  );
  return router;
}
