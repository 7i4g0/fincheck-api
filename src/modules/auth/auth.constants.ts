export const ACCESS_TOKEN_COOKIE = 'granaemordem_token';

export const ACCESS_TOKEN_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  // Host-only: o navegador associa o cookie ao domínio visível da requisição.
  // Pelo proxy /api, isso significa granaemordem.app e elimina a dependência
  // de x-forwarded-host/Domain, que pode apontar para o host interno da API.
  sameSite: 'lax' as const,
  maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days (Express uses maxAge in ms)
  path: '/',
};
