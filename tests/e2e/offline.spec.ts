import { expect, test } from '@playwright/test';

test('loads the production app without requesting external network resources', async ({ context, page, baseURL }) => {
  const localOrigin = new URL(baseURL!).origin;
  const denied: string[] = [];
  await context.route('**/*', async route => {
    const address = new URL(route.request().url());
    if ((address.protocol === 'http:' || address.protocol === 'https:') && address.origin !== localOrigin) {
      denied.push(address.origin);
      await route.abort();
    } else await route.continue();
  });
  const reply = await page.goto('/');
  expect(reply?.headers()['content-security-policy']).toContain("connect-src 'none'");
  await expect(page.locator('.circuit-svg')).toBeVisible();
  expect(denied).toEqual([]);
});
