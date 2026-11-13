import bcrypt from 'bcryptjs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { GameError } from '../engine/types';
import type { UserRepository } from '../repo/interfaces';

const credentials = z.object({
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
    return jwt.sign({ sub: id, login } satisfies TokenPayload, this.secret, { expiresIn: '30d' });
  }

  register(input: unknown): { token: string; login: string } {
    const parsed = credentials.safeParse(input);
    if (!parsed.success) throw new GameError('invalid_credentials_format', {}, 400);
    const { login, password } = parsed.data;
    if (this.users.findByLogin(login)) throw new GameError('login_taken', {}, 409);
    const user = this.users.create(login, bcrypt.hashSync(password, 10));
    return { token: this.token(user.id, user.login), login: user.login };
  }

  login(input: unknown): { token: string; login: string } {
    const parsed = credentials.safeParse(input);
    if (!parsed.success) throw new GameError('bad_login', {}, 401);
    const user = this.users.findByLogin(parsed.data.login);
    if (!user || !bcrypt.compareSync(parsed.data.password, user.passwordHash)) throw new GameError('bad_login', {}, 401);
    return { token: this.token(user.id, user.login), login: user.login };
  }

  verify(token: string): TokenPayload {
    try {
      const payload = jwt.verify(token, this.secret) as unknown as TokenPayload;
      if (!this.users.findById(Number(payload.sub))) throw new Error('gone');
      return { sub: Number(payload.sub), login: payload.login };
    } catch {
      throw new GameError('unauthorized', {}, 401);
    }
  }

  /** Express middleware: requires `Authorization: Bearer <token>`. */
  middleware = (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return next(new GameError('unauthorized', {}, 401));
    try {
      const payload = this.verify(token);
      (req as AuthedRequest).userId = payload.sub;
      (req as AuthedRequest).userLogin = payload.login;
      next();
    } catch (e) {
      next(e);
    }
  };
}

export function authRouter(auth: AuthService): Router {
  const router = Router();
  router.post('/register', (req, res) => {
    res.status(201).json(auth.register(req.body));
  });
  router.post('/login', (req, res) => {
    res.json(auth.login(req.body));
  });
  return router;
}
