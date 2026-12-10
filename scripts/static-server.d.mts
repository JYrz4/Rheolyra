import type http from 'node:http';
import type { BuildIdentity } from './launcher-helper.mjs';
export const OHMNIA_SERVICE_ID: string;
export const CONTENT_SECURITY_POLICY: string;
export type VerifiedApp = { identity: BuildIdentity; files: Map<string, Buffer> };
export function loadVerifiedApp(appDir: string): VerifiedApp;
export function createStaticServer(app: VerifiedApp, port: number): http.Server;
export function startStaticServer(app: VerifiedApp, port: number): Promise<{ server: http.Server; ended: Promise<void>; stop(): void }>;
export function verifyPackage(root: string, required?: string[]): number;
