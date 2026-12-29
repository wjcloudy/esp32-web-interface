import { test, expect, openApp, gotoTab } from './fixtures.mjs';

// Settings is split into three sub-tabs; Device & Connection is the default
async function gotoSubTab(page, label) {
  await page.locator('#settings-subtabs .page-pill', { hasText: label }).click();
}
const gotoWebSubTab = (page) => gotoSubTab(page, 'Web Interface');

test.describe('Settings tab', () => {
  test('maintenance console is hidden in default builds and off in opt-in builds', async ({ page, mock }) => {
    await openApp(page, mock); await gotoTab(page, 'Settings');
    await expect(page.getByText('applies after the next reboot').first()).toBeVisible(); // settings loaded
    const box = page.locator('#serial-console-box');
    const toggle = box.getByRole('checkbox');
    await expect(box).toHaveCount(0);
    const denied = await fetch(mock.url + '/settings?serial_console=1', { method: 'POST' });
    expect(denied.status).toBe(409);
    await fetch(mock.url + '/__test/serial-build?enabled=1');
    await page.reload(); await gotoTab(page, 'Settings');
    await expect(toggle).toBeEnabled(); await expect(toggle).not.toBeChecked();
    await expect(box).toContainText('bypasses users and roles');
    await box.locator('label.toggle-row').click();
    await expect.poll(async () => (await mock.state()).settings.serial_console).toBe(true);
    await page.reload(); await gotoTab(page, 'Settings'); await expect(toggle).toBeChecked();
    await box.locator('label.toggle-row').click();
    await expect.poll(async () => (await mock.state()).settings.serial_console).toBe(false);
  });

  test('a rejected console setting does not appear enabled', async ({ page, mock }) => {
    await fetch(mock.url + '/__test/serial-build?enabled=1');
    await openApp(page, mock); await gotoTab(page, 'Settings');
    await page.route('**/settings?serial_console=*', route => route.fulfill({ status: 409, contentType: 'application/json', body: '{"error":"UART conflict"}' }));
    const box = page.locator('#serial-console-box');
    await box.locator('label.toggle-row').click();
    await expect(box.getByRole('checkbox')).not.toBeChecked();
    await expect(box.getByRole('alert')).toContainText('UART conflict');
  });
  test('UART pins: board preset fills them and they persist on save', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    // UART is the default interface; a board preset fills the pins (mock=esp32)
    const preset = page.locator('#uart-board-preset');
    await expect(preset.locator('option', { hasText: 'Wemos' })).toHaveCount(1);
    await preset.selectOption({ label: 'Wemos + OpenInverter (TX3 / RX1)' });
    await expect(page.locator('#uart-rx-pin')).toHaveValue('1');
    await expect(page.locator('#uart-tx-pin')).toHaveValue('3');
    await expect(preset).toHaveValue('wemos-oi'); // the board the pins match
    // Tweak one and save via the interface Save button
    await page.locator('#uart-tx-pin').selectOption('17');
    await expect(preset).toHaveValue(''); // now Custom pins
    await page.locator('#iface-save').click();
    await expect.poll(async () => (await mock.state()).settings.uart_tx_pin).toBe(17);
    expect((await mock.state()).settings.uart_rx_pin).toBe(1);
  });

  test('SD card probing is off by default; turning it on is saved for the next boot', async ({ page, mock }) => {
    expect((await mock.state()).settings).toMatchObject({ sd_available: true, sd_enabled: false, sd_card: false });
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    const box = page.locator('#sd-card-box');
    const toggle = box.getByRole('checkbox', { name: 'Probe for an SD card at boot' });
    await expect(toggle).not.toBeChecked();
    await expect(page.locator('#sd-card-help')).toContainText('Off by default');
    await expect(page.locator('#sd-card-help')).toContainText('Not probed at this boot.');
    await box.locator('label.toggle-row').click();
    await expect(toggle).toBeChecked();
    await expect.poll(async () => (await mock.state()).settings.sd_enabled).toBe(true);
    // After a reboot with a card fitted, the saved setting wins and the card is found
    await fetch(mock.url + '/__test/sd-boot?card=1');
    await page.reload();
    await gotoTab(page, 'Settings');
    await expect(toggle).toBeChecked();
    await expect(page.locator('#sd-card-help')).toContainText('Card detected.');
    // And back off
    await box.locator('label.toggle-row').click();
    await expect.poll(async () => (await mock.state()).settings.sd_enabled).toBe(false);
  });

  test('sub-tabs split device and web-interface cards', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    // Device & Connection is the default sub-tab
    await expect(page.locator('h3', { hasText: 'Data Interface' })).toBeVisible();
    await expect(page.locator('h3', { hasText: 'Appearance & Display' })).toHaveCount(0);
    await gotoWebSubTab(page);
    await expect(page.locator('h3', { hasText: 'Appearance & Display' })).toBeVisible();
    await expect(page.locator('h3', { hasText: 'Data Interface' })).toHaveCount(0);
    await expect(page.locator('h3', { hasText: /^Theme$/ })).toHaveCount(0);
    // Keep-awake renders as a full-size switch next to bold text, not a ToggleRow
    const wrap = page.locator('div', { has: page.locator('span', { hasText: /^Keep screen awake$/ }) }).last();
    await expect(wrap.locator('label.switch input[type="checkbox"]')).toHaveCount(1);
  });

  test('CAN scan stays disabled until the interface change is saved', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    // Pick CAN Bus on the segmented control — an unsaved change
    await page.locator('.seg button', { hasText: 'CAN Bus' }).click();
    const scan = page.locator('#can-scan-btn');
    await expect(scan).toBeDisabled();
    await expect(page.locator('#settings')).toContainText('Unsaved changes');
    // Save applies the mode; scanning becomes available
    await page.locator('#iface-save').click();
    await expect(scan).toBeEnabled();
    await expect.poll(async () => (await mock.state()).settings.can_mode).toBe(true);
    await expect(page.locator('#settings')).not.toContainText('Unsaved changes');
    // ...and a scan now actually reaches the bus
    await scan.click();
    await expect(scan).toContainText('Found 1 device(s)');
    // Editing a CAN parameter dirties the config again -> scan re-disabled
    await page.locator('#can-rx-pin').selectOption('13');
    await expect(scan).toBeDisabled();
  });

  test('CAN board preset fills the pins and transceiver enable pins persist', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await page.locator('.seg button', { hasText: 'CAN Bus' }).click();
    const preset = page.locator('#can-board-preset');
    // Only presets for this board's architecture (mock = esp32) are offered
    await expect(preset.locator('option', { hasText: 'LilyGO T-CAN485' })).toHaveCount(1);
    await expect(preset.locator('option', { hasText: 'T-2CAN' })).toHaveCount(0); // ESP32-S3 only
    await preset.selectOption({ label: 'LilyGO T-CAN485' });
    // Enable pins fill from the preset
    await expect(page.locator('#can-pwr-pin')).toHaveValue('16');
    await expect(page.locator('#can-en-pin')).toHaveValue('23');
    // Save and confirm everything landed on the device (incl. the inverted enable pin)
    await page.locator('#iface-save').click();
    await expect.poll(async () => (await mock.state()).settings.can_pwr_pin).toBe(16);
    const s = (await mock.state()).settings;
    expect(s).toMatchObject({ can_rx_pin: 26, can_tx_pin: 27, can_en_pin: 23, can_en_inv: true, can_pwr_inv: false });
    // Blank enable pin round-trips as unused (-1)
    await page.locator('#can-en-pin').selectOption('');
    await page.locator('#iface-save').click();
    await expect.poll(async () => (await mock.state()).settings.can_en_pin).toBe(-1);
  });

  test('pin dropdowns offer only the pins this chip can use for each job', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await page.locator('.seg button', { hasText: 'CAN bus' }).click();
    await expect(page.locator('#can-rx-pin')).toHaveValue('4');
    const values = (sel) => page.locator(sel + ' option').evaluateAll(os => os.map(o => o.value));
    const rx = await values('#can-rx-pin'), tx = await values('#can-tx-pin'), led = await values('#can-led-pin');
    expect(rx).not.toContain('8'); // flash pin (classic ESP32)
    expect(rx).not.toContain('20'); // no such GPIO
    expect(rx).toContain('35'); // input-only: fine for RX
    expect(tx).not.toContain('35'); // ...but can't drive TX
    expect(led[0]).toBe(''); // optional pins start with "Not used"
    expect(led).not.toContain('36');
    // Invert only applies to a pin that's in use
    await expect(page.locator('#can-led-inv')).toBeDisabled();
    await page.locator('#can-led-pin').selectOption('2');
    await expect(page.locator('#can-led-inv')).toBeEnabled();
  });

  test('Save refuses two jobs on one pin, and sends nothing', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await page.locator('.seg button', { hasText: 'CAN bus' }).click();
    await page.locator('#can-led-pin').selectOption('5'); // the TX pin
    await page.locator('#iface-save').click();
    await expect(page.locator('#iface-pin-err')).toHaveText("TX pin and Activity LED can't both use GPIO 5.");
    expect((await mock.state()).settings.can_mode).toBe(false); // nothing was sent
    await page.locator('#can-led-pin').selectOption('2');
    await expect(page.locator('#iface-pin-err')).toHaveCount(0); // editing clears it
    await page.locator('#iface-save').click();
    await expect.poll(async () => (await mock.state()).settings.can_led_pin).toBe(2);
    expect((await mock.state()).settings.can_mode).toBe(true);
    await expect(page.locator('#iface-status')).toContainText('Saved');
  });

  test("a saved pin the chip can't use shows as such and must be changed", async ({ page, mock }) => {
    // e.g. one saved by an older version that didn't check
    await page.route(/\/settings$/, async r => {
      if (r.request().method() !== 'GET') return r.continue();
      const res = await r.fetch();
      r.fulfill({ response: res, json: { ...(await res.json()), uart_tx_pin: 35 } });
    });
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await expect(page.locator('#uart-tx-pin option:checked')).toHaveText('35 (not usable)');
    await page.locator('#iface-save').click();
    await expect(page.locator('#iface-pin-err')).toHaveText('TX pin (GPIO 35) can only be an input on this chip. Pick another pin.');
  });

  test('instant toggles are put back when the device refuses them', async ({ page, mock }) => {
    await page.route('**/settings?ap_fallback=*', r => r.fulfill({ status: 500, body: 'nope' }));
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    const row = page.locator('.toggle-row', { hasText: 'Access point only as fallback' });
    await row.click();
    await expect(page.locator('#oi-toasts .oi-toast')).toContainText("Couldn't change the access point fallback");
    await expect(row.locator('input')).not.toBeChecked();
  });

  test('board presets are filtered to the device architecture', async ({ page, mock }) => {
    // ESP32-S3 board: only its preset is offered
    await fetch(mock.url + '/__test/set-arch?a=esp32s3');
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await page.locator('.seg button', { hasText: 'CAN Bus' }).click();
    const preset = page.locator('#can-board-preset');
    await expect(preset.locator('option', { hasText: 'T-2CAN' })).toHaveCount(1);
    await expect(preset.locator('option', { hasText: 'Generic ESP32' })).toHaveCount(0);
    await expect(preset.locator('option', { hasText: 'T-CAN485' })).toHaveCount(0);
  });

  test('no board presets shown when the device does not report an architecture', async ({ page, mock }) => {
    // Old firmware (no arch field) must not guess — the preset dropdown is hidden
    await fetch(mock.url + '/__test/set-arch'); // clear arch
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await page.locator('.seg button', { hasText: 'CAN Bus' }).click();
    await expect(page.locator('#can-board-preset')).toHaveCount(0);
    // The manual pin fields are still there
    await expect(page.locator('#can-pwr-pin')).toBeVisible();
  });

  test('device nickname saves to the device and shows in the sidebar and tab title', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await page.locator('#dev-name').fill('Bench Rig');
    await page.locator('div', { has: page.locator('#dev-name') }).last().locator('button', { hasText: 'Save' }).click();
    await expect.poll(async () => (await mock.state()).settings.dev_name).toBe('Bench Rig');
    await expect(page.locator('#device-name')).toContainText('Bench Rig');
    await expect(page).toHaveTitle(/Bench Rig/);
  });

  test('WiFi card shows station signal strength and the AP-fallback toggle posts', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    // Live link state from /wifi-status: SSID, IP and signal bars
    await expect(page.locator('#settings')).toContainText('Connected to');
    await expect(page.locator('#settings')).toContainText('mocknet');
    await expect(page.locator('#wifi-signal')).toContainText('-58 dBm · Good');
    await expect(page.locator('#wifi-signal i.on')).toHaveCount(3); // -58 = 3 of 4 bars
    // The fallback toggle persists to the device
    await page.locator('.toggle-row', { hasText: 'Access point only as fallback' }).locator('.slider').click();
    await expect.poll(async () => (await mock.state()).settings.ap_fallback).toBe(true);
  });

  test('low power Wi-Fi: the toggle saves, and a brownout start is explained', async ({ page, mock }) => {
    let start = '';
    await page.route('**/wifi-status', async r => {
      const res = await r.fetch();
      await r.fulfill({ response: res, json: { ...await res.json(), low_power_start: start } });
    });
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    const row = page.locator('.toggle-row', { hasText: 'Low power Wi-Fi' });
    await expect(row.locator('input')).not.toBeChecked();
    await expect(page.locator('#wifi-signal')).toBeVisible(); // status loaded
    await expect(page.locator('#wifi-brownout')).toHaveCount(0);
    await expect(page.locator('#wifi-power-restart')).toHaveCount(0);

    // Fell back on its own: the notice shows while the setting stays off
    start = 'brownout';
    await expect(page.locator('#wifi-brownout')).toContainText('goes back to normal power', { timeout: 10000 });
    await expect(row.locator('input')).not.toBeChecked();
    await row.locator('.slider').click();
    await expect.poll(async () => (await mock.state()).settings.wifi_low_power).toBe(true);
    await expect(page.locator('#wifi-brownout')).toContainText('stays on after a restart');
    await expect(page.locator('#wifi-tx-power')).toHaveText('Now 13 dBm (about 20 mW).', { timeout: 10000 });

    // Started low because of the setting, then turned off: needs a restart
    start = 'setting';
    await expect(page.locator('#wifi-brownout')).toHaveCount(0, { timeout: 10000 });
    await expect(page.locator('#wifi-power-restart')).toHaveCount(0);
    await row.locator('.slider').click();
    await expect.poll(async () => (await mock.state()).settings.wifi_low_power).toBe(false);
    await expect(page.locator('#wifi-power-restart')).toBeVisible();
  });

  test('Debug: CPU speed saves, asks for a restart, and explains a brownout slowdown', async ({ page, mock }) => {
    let live = { low_power_start: '', cpu_mhz: 240 };
    await page.route('**/wifi-status', async r => {
      const res = await r.fetch();
      await r.fulfill({ response: res, json: { ...await res.json(), ...live } });
    });
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    const sel = page.locator('#cpu-mhz');
    await expect(sel).toHaveValue('240');
    await expect(page.locator('#cpu-now')).toHaveText('Now 240 MHz.');
    await expect(page.locator('#cpu-restart')).toHaveCount(0);
    await sel.selectOption('80');
    await expect.poll(async () => (await mock.state()).settings.cpu_mhz).toBe(80);
    await expect(page.locator('#cpu-restart')).toHaveText('Reboot to run at 80 MHz');

    // The reboot is offered there, and asks first
    let reboots = 0;
    await page.route('**/reboot', r => { reboots++; live = { low_power_start: '', cpu_mhz: 80 }; return r.fulfill({ body: 'Rebooting...' }); });
    await page.locator('#cpu-reboot').click();
    await page.locator('#reset-modal-modal-overlay button', { hasText: 'Cancel' }).click();
    await expect(page.locator('#reset-modal-modal-overlay')).toHaveCount(0);
    expect(reboots).toBe(0);
    await page.locator('#cpu-reboot').click();
    await page.locator('#reset-confirm').click();
    await expect.poll(() => reboots).toBe(1);
    await expect(page.locator('#cpu-now')).toHaveText('Now 80 MHz.', { timeout: 10000 });
    await expect(page.locator('#cpu-reboot')).toHaveCount(0);

    // A brownout caps it at 160 for this boot
    await sel.selectOption('240');
    live = { low_power_start: 'brownout', cpu_mhz: 160 };
    await expect(page.locator('#cpu-brownout')).toContainText('Slowed to 160 MHz after a brownout.', { timeout: 10000 });
    await expect(page.locator('#cpu-brownout')).toContainText('goes back to 240 MHz');
    await expect(page.locator('#cpu-reboot')).toBeVisible();

    // Low power Wi-Fi keeps the cap, so a restart no longer brings 240 back
    await page.locator('.toggle-row', { hasText: 'Low power Wi-Fi' }).locator('.slider').click();
    await expect(page.locator('#cpu-brownout')).toContainText('stays at 160 MHz');
    await expect(page.locator('#cpu-reboot')).toHaveCount(0);
    await expect(page.locator('#cpu-capped')).toBeVisible();

    // A refused change is put back
    await page.route('**/settings?cpu_mhz=*', r => r.fulfill({ status: 500, body: 'nope' }));
    await sel.selectOption('80');
    await expect(page.locator('#oi-toasts .oi-toast')).toContainText("Couldn't change the CPU speed");
    await expect(sel).toHaveValue('240');
  });

  test('the Status tile sets its own figures; Settings no longer has a Dashboard picker', async ({ page, mock }) => {
    // A choice saved with the old Settings picker is still the Status tile's
    // default when its own Figures field is empty
    await fetch(mock.url + '/__test/put-file?name=uiprefs.json', { method: 'POST', body: JSON.stringify({ dashMetrics: ['udc', 'speed', 'opmode'] }) });
    await openApp(page, mock);
    await expect(page.locator('.metric-label', { hasText: 'Motor speed' })).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.metric-label', { hasText: /^opmode$/ })).toBeVisible();
    // Enum metric shows its resolved label, not the raw number
    const opmodeMetric = page.locator('.metric', { hasText: 'opmode' });
    await expect(opmodeMetric.locator('.metric-value')).toContainText('Off');
    await gotoTab(page, 'Settings');
    await gotoWebSubTab(page);
    await expect(page.locator('select[title^="Dashboard value"]')).toHaveCount(0);
    await expect(page.locator('#settings h3', { hasText: /^Dashboard$/ })).toHaveCount(0);
  });

  test('theme and accent persist to the device (uiprefs.json)', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await gotoWebSubTab(page);
    // Pick a preset accent swatch and switch to dark theme
    await page.locator('.accent-swatches .swatch').nth(1).click();
    await page.locator('select.styled').first().selectOption('dark');
    // Debounced write lands on the ESP
    await expect.poll(async () => (await mock.state()).files, { timeout: 5000 }).toContain('uiprefs.json');
    await expect.poll(async () => (await fetch(mock.url + '/uiprefs.json').then(r => r.json())).theme).toBe('dark');
    const prefs = await fetch(mock.url + '/uiprefs.json').then(r => r.json());
    expect(prefs.theme).toBe('dark');
    expect(prefs.accentColor).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  test('device-stored uiprefs apply on load in a fresh browser', async ({ page, mock }) => {
    // Seed the device file, then open the app with clean localStorage
    const prefs = { theme: 'dark', accentColor: '#ff6b8b', dashMetrics: ['speed', 'udc'] };
    await fetch(mock.url + '/__test/put-file?name=uiprefs.json', { method: 'POST', body: JSON.stringify(prefs) });
    await openApp(page, mock);
    await expect.poll(async () => page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('#ff6b8b');
    // Device-stored dashboard metrics apply too (speed shows on the hero card)
    await expect(page.locator('.metric-label', { hasText: 'Motor speed' })).toBeVisible({ timeout: 10000 });
  });

  test('export settings produces a JSON bundle download', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await gotoSubTab(page, 'Configuration'); // backup/restore moved to its own sub-tab
    const dlPromise = page.waitForEvent('download');
    await page.locator('button', { hasText: 'Export settings' }).click();
    const dl = await dlPromise;
    const stream = await dl.createReadStream();
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    const bundle = JSON.parse(Buffer.concat(chunks).toString());
    expect(bundle.type).toBe('openinverter-ui-settings');
  });

  test('import settings uploads layout files to the device and reloads', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await gotoSubTab(page, 'Configuration');
    page.on('dialog', d => d.accept());
    const bundle = {
      type: 'openinverter-ui-settings',
      favorites: { p: ['fweak'], s: [] },
      gauges: { items: [{ name: 'udc' }] },
    };
    await page.locator('#ui-settings-import').setInputFiles({
      name: 'backup.json', mimeType: 'application/octet-stream', // Android-style mime
      buffer: Buffer.from(JSON.stringify(bundle)),
    });
    // gauges.json uploads after favorites.json, so poll for the LATER one
    // (a synchronous check right after favorites lands races the gauges POST)
    await expect.poll(async () => (await mock.state()).files).toContain('gauges.json');
    expect((await mock.state()).files).toContain('favorites.json');
  });

  test('individual files back up and restore from the Configuration sub-tab', async ({ page, mock }) => {
    // Seed a presets file to back up
    await fetch(mock.url + '/__test/put-file?name=presets.json', {
      method: 'POST', body: JSON.stringify({ v: 1, presets: [{ id: 1, name: 'Track', params: { fweak: 72 } }] }),
    });
    // One handler for the whole test — a second registration would race the
    // first for the same dialog
    const dialogs = [];
    page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await gotoSubTab(page, 'Configuration');
    // Backup downloads the raw device file
    const row = page.locator('.preset-row', { hasText: 'Parameter presets' });
    const dlPromise = page.waitForEvent('download');
    await row.locator('button', { hasText: 'Backup' }).click();
    const dl = await dlPromise;
    expect(dl.suggestedFilename()).toBe('presets.json');
    const chunks = [];
    for await (const c of await dl.createReadStream()) chunks.push(c);
    expect(JSON.parse(Buffer.concat(chunks).toString()).presets[0].name).toBe('Track');
    // Restore replaces a single file (after a shape check + confirm)
    await page.locator('#single-import-gauges').setInputFiles({
      name: 'gauges.json', mimeType: 'application/octet-stream',
      buffer: Buffer.from(JSON.stringify({ v: 3, pages: [{ id: 1, name: 'Restored', items: [] }] })),
    });
    await expect.poll(async () => (await mock.state()).files).toContain('gauges.json');
    const saved = await fetch(mock.url + '/gauges.json').then(r => r.json());
    expect(saved.pages[0].name).toBe('Restored');
    // A wrong-shaped file is refused: a presets file can't restore as gauges.
    // (The app reloads ITSELF after a successful restore — our reload may
    // race it and abort; either way a loaded page follows.)
    await page.reload().catch(() => {});
    await expect(page.locator('#version')).toContainText('Web: v0.1-mock');
    await gotoTab(page, 'Settings');
    await gotoSubTab(page, 'Configuration');
    const before = dialogs.length;
    await page.locator('#single-import-gauges').setInputFiles({
      name: 'presets.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ v: 1, presets: [] })),
    });
    await expect.poll(() => dialogs.length).toBeGreaterThan(before);
    expect(dialogs[dialogs.length - 1]).toContain("doesn't look like a gauge pages file");
    // ...and gauges.json on the device is untouched
    expect((await fetch(mock.url + '/gauges.json').then(r => r.json())).pages[0].name).toBe('Restored');
  });
  test('WiFi station and AP settings post to /wifi', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    const ssid = page.locator('#sta-ssid');
    await expect(ssid).toHaveValue('mocknet'); // parsed from the templated wifi.html
    await ssid.fill('garage');
    await page.locator('#sta-pw').fill('secret-pass');
    await page.locator('#sta-save').click();
    await expect(page.locator('#settings')).toContainText('Station settings saved');
    await expect.poll(async () => (await mock.state()).wifi.staSSID).toBe('garage');

    const ap = page.locator('#ap-ssid');
    await expect(ap).toHaveValue('inverter');
    await ap.fill('inverter-2');
    await page.locator('#ap-pw').fill('longenough');
    await page.locator('#ap-save').click();
    await expect.poll(async () => (await mock.state()).wifi.apSSID).toBe('inverter-2');
  });

  // Regression: saveWiFi ignored the firmware's 400 and claimed success
  test('a too-short AP passphrase reports the device rejection', async ({ page, mock }) => {
    await openApp(page, mock);
    await gotoTab(page, 'Settings');
    await page.locator('#ap-pw').fill('short');
    await page.locator('#ap-save').click();
    await expect(page.locator('#wifi-msg')).toContainText(/failed|8\+ characters/i);
    await expect(page.locator('#settings')).not.toContainText('AP settings saved');
  });
});
