import { customAlphabet } from 'nanoid';
export const nid = customAlphabet('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', 12);
export const nowIso = () => new Date().toISOString();
export const isoDate = (d=new Date()) => d.toISOString().slice(0,10);
export const minutesBefore = (iso, m=1) => new Date(new Date(iso).getTime()-m*60000).toISOString();
