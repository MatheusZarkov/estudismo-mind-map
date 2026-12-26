export class TAbstractFile { path = ''; name = ''; parent: TFolder | null = null; }
export class TFile extends TAbstractFile { basename = ''; extension = 'md'; stat = { mtime: 0, ctime: 0, size: 0 }; }
export class TFolder extends TAbstractFile { children: TAbstractFile[] = []; isRoot() { return this.path === '/'; } }
export const getAllTags = (cache: { tags?: string[] }) => cache.tags ?? [];
export const getIcon = () => null;
export const getLanguage = () => 'en';
export const normalizePath = (path: string) => path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
export const requestUrl = () => Promise.reject(new Error('Tests never use the network'));
