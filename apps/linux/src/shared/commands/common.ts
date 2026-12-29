// Schema pieces shared by the per-feature command lists.
import { z } from 'zod';

export const path = z.string().min(1).max(4096);
export const time = z.number().finite().min(0).max(24 * 3600);
export const id = z.string().min(1).max(512);
export const cmd = <T extends string, S extends z.ZodRawShape = {}>(type: T, shape?: S) =>
  z.object({ type: z.literal(type), ...(shape ?? ({} as S)) });
