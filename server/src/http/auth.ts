import bcrypt from 'bcryptjs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { GameError } from '../engine/types';
import { DuplicateLoginError, type UserRepository } from '../repo/interfaces';
import { asyncHandler } from './async';

/** bcrypt cost factor (2^10 rounds). */
export const BCRYPT_COST = 10;
/** Tokens expire; the client signs in again afterwards. */
const TOKEN_TTL = '30d';

/** Login and password rules (also checked for the dev test user from the environment). */
export const credentials = z.object({
  login: z
    .string()
    .trim()
    .min(3)
    .max(20)
    .regex(/^[\p{L}\p{N}_.-]+$/u),
  password: z.string().min(6).max(72),
});

export interface AuthedRequest extends Request {
  userId: number;
  userLogin: string;
}

interface TokenPayload {
  sub: number;
  login: string;
}

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly secret: string,
  ) {}

  private token(id: number, login: string): string {
    return jwt.sign({ sub: id, login } satisfies TokenPayload, this.secret, { expiresIn: TOKEN_TTL });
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
    const parsed = credentials.safeParse(input);
    if (!parsed.success) throw new GameError('bad_login', {}, 401);
    const user = await this.users.findByLogin(parsed.data.login);
    if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) throw new GameError('bad_login', {}, 401);
    return { token: this.token(user.id, user.login), login: user.login };
  }

  async verify(token: string): Promise<TokenPayload> {
    let payload: TokenPayload;
    try {
      payload = jwt.verify(token, this.secret) as unknown as TokenPayload;
    } catch {
      throw new GameError('unauthorized', {}, 401);
    }
    // A valid signature is not enough: the account must still exist.
    if (!(await this.users.findById(Number(payload.sub)))) throw new GameError('unauthorized', {}, 401);
    return { sub: Number(payload.sub), login: payload.login };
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
