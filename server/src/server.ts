import type { Express } from 'express';
import { createApp } from './app';
import { AuthService, authRouter } from './http/auth';
import type { Repositories } from './repo/interfaces';

export interface ServerOptions {
  jwtSecret: string;
}

/** Composition root of the HTTP layer: wires repositories into services and routers. */
export function createServer(repos: Repositories, options: ServerOptions): Express {
  const auth = new AuthService(repos.users, options.jwtSecret);
  return createApp({
    mountApi: (api) => {
      api.use('/auth', authRouter(auth));
    },
  });
}
