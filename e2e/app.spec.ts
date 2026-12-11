import { expect, test } from '@playwright/test';

test('jumelage par QR, code PIN puis accueil', async ({ page, browser }) => {
  // 1. La voiture affiche le QR code et le code de vérification
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Autoriser cette voiture' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'QR code de jumelage' })).toBeVisible();
  const code = (await page.getByTestId('pairing-code').textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/);

  // 2. Le téléphone de l'administrateur ouvre le lien du QR code, se connecte et autorise
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await phone.goto(`./#/approuver?code=${code}`);
  await phone.getByLabel('Mot de passe').fill(process.env.E2E_ADMIN_PASSWORD!);
  await phone.getByRole('button', { name: 'Se connecter' }).click();
  await expect(phone.getByLabel('Code de vérification')).toHaveValue(code);
  await phone.getByRole('button', { name: 'Autoriser' }).click();
  await expect(phone.getByRole('heading', { name: /est autorisé/ })).toBeVisible();

  // 3. La voiture passe d'elle-même au code PIN
  await expect(page.getByRole('heading', { name: 'Code PIN' })).toBeVisible({ timeout: 10_000 });
  for (const d of '1350') await page.getByRole('button', { name: d, exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Tentatives restantes : 4');
  for (const d of '1357') await page.getByRole('button', { name: d, exact: true }).click();

  // 4. Accueil : aucune source pour l'instant
  // Arrivée sur les favoris, puis les chaînes
  await expect(page.getByRole('heading', { name: 'Favoris', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Live TV' }).click();
  await expect(page.getByRole('heading', { name: 'Live TV' })).toBeVisible();
  await expect(page.getByText('Aucune source')).toBeVisible();
  await page.getByRole('link', { name: 'Ajouter une source' }).click();
  await expect(page.getByRole('heading', { name: 'Ajouter une source' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retirer FR', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retirer FRANCE' })).toBeVisible();

  // 5. Réglages : l'appareil apparaît dans la liste
  await page.goto('./#/appareils');
  await expect(page.getByText('CET APPAREIL')).toBeVisible();
});
