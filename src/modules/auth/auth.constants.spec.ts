/// <reference types="jest" />

import { ACCESS_TOKEN_COOKIE_OPTIONS } from './auth.constants';

describe('ACCESS_TOKEN_COOKIE_OPTIONS', () => {
  test('uses a host-only cookie compatible with the same-origin /api proxy', () => {
    expect(ACCESS_TOKEN_COOKIE_OPTIONS).toEqual(
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
      }),
    );
    expect(ACCESS_TOKEN_COOKIE_OPTIONS).not.toHaveProperty('domain');
  });
});