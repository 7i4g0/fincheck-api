import handler from '../src/main';

function getOriginalPath(value: unknown): string {
  const path = Array.isArray(value) ? value.join('/') : String(value ?? '');
  return path ? `/${path.replace(/^\/+/, '')}` : '/';
}

export default async function vercelHandler(req: any, res: any) {
  const originalPath = getOriginalPath(req.query?.__path);
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(req.query ?? {})) {
    if (key === '__path') continue;

    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) query.append(key, String(item));
    }
  }

  const queryString = query.toString();
  req.url = queryString ? `${originalPath}?${queryString}` : originalPath;
  req.originalUrl = req.url;

  return handler(req, res);
}