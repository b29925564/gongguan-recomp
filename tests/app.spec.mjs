/* RECOMP 瀏覽器測試
   每一條都對應一個真的發生過、或是這次修掉的問題。
   時間固定在 2026-09-23（台北，A 日），外部網路（字型、圖示）一律擋掉，
   讓結果不受日期與網路影響。 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TODAY = new Date('2026-09-23T10:00:00+08:00');

/* 每個測試：固定時間、擋外部網路、收集 JS 錯誤 */
test.beforeEach(async ({ page }, info) => {
  await page.clock.setFixedTime(TODAY);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  info.pageErrors = [];
  page.on('pageerror', e => info.pageErrors.push(e.message));
});

test.afterEach(async ({ page }, info) => {
  /* app 自己的錯誤列（#errorBanner）出現就算失敗 */
  const banner = await page.evaluate(() => {
    const b = document.getElementById('errorBanner');
    return b && getComputedStyle(b).display !== 'none' ? b.textContent : null;
  }).catch(() => null);
  expect(info.pageErrors || [], 'uncaught page errors').toEqual([]);
  expect(banner, 'error banner').toBeNull();
});

/* 既有使用者：沿用原版課表、不顯示第一次打開的引導 */
async function open(page, seed){
  await page.goto('./');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('rcmeta_onboarded', '1'); });
  if(seed) await page.evaluate(seed);
  await page.goto('./');
  await expect(page.locator('#dpTitle')).not.toHaveText('—');
}

const chestSets = page => page.locator('[data-ex-row="chest_press"] .set-check');
/* 動作一次只展開一個：要點某個動作的組數前先展開它 */
const openRow = (page, id) => page.evaluate(x => openExercise(x), id);
const stored = (page, key) => page.evaluate(k => localStorage.getItem(k), key);

/* 往前找最近的幾個 A 日（不含今天），由舊到新 */
const PAST_A_DAYS = (n) => `(() => {
  const out = []; const d = new Date(); d.setHours(12,0,0,0);
  while(out.length < ${n}){ d.setDate(d.getDate() - 1); if(getPlanForDate(d).train === 'A') out.unshift(formatDateStr(d)); }
  return out;
})()`;


test.describe('發版', () => {
  test('version.json 與 APP_VERSION 一致', () => {
    /* v3.2.0 上線時 version.json 還停在 v3.1.0，每次打開都跳「有新版本」 */
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const appVersion = html.match(/const APP_VERSION = '([^']+)'/)[1];
    const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
    expect(version).toBe(appVersion);
  });

  test('manifest 與 apple-touch-icon 指到的圖示都存在', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const files = manifest.icons.map(i => i.src).concat(html.match(/rel="apple-touch-icon" href="([^"]+)"/)[1]);
    for(const f of files) expect(fs.existsSync(path.join(ROOT, f.replace(/^\.?\//, ''))), f).toBe(true);
    expect(manifest.icons.some(i => i.purpose === 'maskable')).toBe(true);
    for(const s of manifest.screenshots) expect(fs.existsSync(path.join(ROOT, s.src.replace(/^\//, ''))), s.src).toBe(true);
    for(const s of manifest.shortcuts) expect(s.url).toMatch(/^\/\?screen=(today|progress|weight|calendar)$/);
  });

  test('只有伺服器版本比較新才提示更新', async ({ page }) => {
    await page.route('**/version.json*', r => r.fulfill({ json: { version: 'v3.1.0' } }));
    await open(page);
    await page.waitForTimeout(300);
    await expect(page.locator('#versionUpdateBanner.show')).toHaveCount(0);

    await page.unroute('**/version.json*');
    await page.route('**/version.json*', r => r.fulfill({ json: { version: 'v99.0.0' } }));
    await page.reload();
    await expect(page.locator('#versionUpdateBanner.show')).toContainText('v99.0.0');
  });

  test('compareVersions 逐段比數字', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => [
      compareVersions('v3.10.0', 'v3.9.2'), compareVersions('v3.3.0', 'v3.3.0'),
      compareVersions('v3.1.0', 'v3.2.0'), compareVersions('3.3', 'v3.3.0'),
    ])).toEqual([1, 0, -1, 0]);
  });
});


test.describe('搜尋', () => {
  test('打開就有結果，篩選與點選都正常', async ({ page }) => {
    /* 原本讀了已刪除的 orderDrawer → TypeError，結果永遠是空的 */
    await open(page);
    await page.click('#searchOpenBtn');
    await expect(page.locator('#searchResults .search-item').first()).toBeVisible();
    await expect(page.locator('#searchResultMeta')).toContainText('找到');

    await page.click('#searchFilterRow [data-filter="rest"]');
    const titles = await page.locator('#searchResults .search-item-title').allTextContents();
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.every(t => t.includes('休息日'))).toBe(true);

    await page.click('#searchFilterRow [data-filter="all"]');
    await page.fill('#searchInput', '2026-09-20');
    await page.locator('#searchResults .search-item').first().click();
    await expect(page.locator('#searchDrawer')).not.toHaveClass(/open/);
    await expect(page.locator('#dpKicker')).toContainText('09/20');
  });

  test('點抽屜外面會關閉', async ({ page }) => {
    await open(page);
    await page.click('#searchOpenBtn');
    await expect(page.locator('#searchDrawer')).toHaveClass(/open/);
    await page.mouse.click(page.viewportSize().width - 5, 400);
    await expect(page.locator('#searchDrawer')).not.toHaveClass(/open/);
  });
});


test.describe('升重', () => {
  test('全部達上限只升一次；點錯再改回來不會重複升', async ({ page }) => {
    await open(page);
    await expect(page.locator('#dpTitle')).toContainText('A日');
    const sets = chestSets(page);
    for(let i = 0; i < 4; i++){ await sets.nth(i).click(); await sets.nth(i).click(); }
    expect(await stored(page, 'recomp_weight_id_chest_press')).toBe('38.5');

    /* 標籤：當天用的重量 + 一個升重徽章，不能出現兩份重量 */
    const label = page.locator('[data-ex-weight="chest_press"]');
    await expect(label).toContainText('36kg · 6–10');
    await expect(label).toContainText('+2.5kg ▲');
    expect((await label.textContent()).match(/kg · /g)).toHaveLength(1);

    /* 紅 → 空：收回升重 */
    await openRow(page, 'chest_press');             /* 做完的動作會自動收起，要改得先展開 */
    await sets.nth(3).click();
    expect(await stored(page, 'recomp_weight_id_chest_press')).toBe('36');
    /* 空 → 完成 → 紅：再升一次，總共還是 +2.5 */
    await sets.nth(3).click(); await sets.nth(3).click();
    expect(await stored(page, 'recomp_weight_id_chest_press')).toBe('38.5');
  });

  test('撤銷之後重量還能點擊修改', async ({ page }) => {
    await open(page);
    const sets = chestSets(page);
    for(let i = 0; i < 4; i++){ await sets.nth(i).click(); await sets.nth(i).click(); }
    await page.click('[data-ex-weight="chest_press"] .bump-undo');
    expect(await stored(page, 'recomp_weight_id_chest_press')).toBe('36');
    await expect(page.locator('[data-edit-weight="chest_press"]')).toHaveCount(1);
    /* 撤銷過的那天不能再被算成升重 */
    expect(await page.evaluate(() => exerciseHistory(exerciseById('chest_press')).at(-1).bump)).toBe(0);
  });
});


test.describe('重量歷史', () => {
  test('打第一組時記下當天的重量', async ({ page }) => {
    await open(page);
    await chestSets(page).first().click();
    expect(await stored(page, 'recomp_log_2026-9-23_chest_press')).toBe('36');
    /* 全部取消 = 沒練，紀錄一起清掉 */
    await chestSets(page).first().click();
    await chestSets(page).first().click();
    expect(await stored(page, 'recomp_log_2026-9-23_chest_press')).toBeNull();
  });

  test('修改過去某天只更正那天，不動現在的重量', async ({ page }) => {
    await open(page, `(() => {
      const [d] = ${PAST_A_DAYS(1)};
      for(let s = 1; s <= 4; s++) localStorage.setItem('recomp_set_id_' + d + '_chest_press_' + s, '1');
      localStorage.setItem('recomp_log_' + d + '_chest_press', '34');
      localStorage.setItem('recomp_weight_id_chest_press', '36');
      window.__pastDay = d;
    })()`);
    const past = await page.evaluate(PAST_A_DAYS(1));
    await page.click('#dpPrev');
    while(!(await page.locator('#dpTitle').textContent()).startsWith('A日')) await page.click('#dpPrev');
    await expect(page.locator('[data-edit-weight="chest_press"]')).toHaveText('34kg');

    await openRow(page, 'chest_press');
    await page.click('[data-edit-weight="chest_press"]');
    await page.fill('.ex-weight-input', '33');
    await page.keyboard.press('Enter');
    expect(await stored(page, `recomp_log_${past[0]}_chest_press`)).toBe('33');
    expect(await stored(page, 'recomp_weight_id_chest_press')).toBe('36');

    /* 回到今天：「上次」要引用更正後的值 */
    await page.click('#dpToday');
    await expect(page.locator('[data-ex-row="chest_press"] .ex-last')).toContainText('33kg');
  });

  test('沒有逐次紀錄的舊資料，從現在的重量往回推', async ({ page }) => {
    await open(page, `(() => {
      const [d1, d2, d3] = ${PAST_A_DAYS(3)};
      const set = (d, v) => { for(let s = 1; s <= 4; s++) localStorage.setItem('recomp_set_id_' + d + '_chest_press_' + s, v); };
      set(d1, '1'); set(d2, '2'); set(d3, '2');
      localStorage.setItem('recomp_weight_id_chest_press', '41');
    })()`);
    const hist = await page.evaluate(() => exerciseHistory(exerciseById('chest_press')).map(s => [s.kg, s.estimated]));
    expect(hist).toEqual([[36, true], [36, true], [38.5, true]]);
  });
});


test.describe('進步', () => {
  const SEED = `(() => {
    const [d1, d2, d3] = ${PAST_A_DAYS(3)};
    const set = (d, v) => { for(let s = 1; s <= 4; s++) localStorage.setItem('recomp_set_id_' + d + '_chest_press_' + s, v); };
    set(d1, '1'); set(d2, '2'); set(d3, '2');
    localStorage.setItem('recomp_log_' + d1 + '_chest_press', '36');
    localStorage.setItem('recomp_log_' + d2 + '_chest_press', '36');
    localStorage.setItem('recomp_bump_' + d2 + '_chest_press', '2.5');
    localStorage.setItem('recomp_log_' + d3 + '_chest_press', '38.5');
    localStorage.setItem('recomp_bump_' + d3 + '_chest_press', '2.5');
    localStorage.setItem('recomp_weight_id_chest_press', '41');
  })()`;

  test('摘要、力量曲線與出席格', async ({ page }) => {
    await open(page, SEED);
    await page.click('.tabbar-btn[data-screen="progress"]');
    await expect(page.locator('#screenProgress')).toBeVisible();

    /* 只有胸推有紀錄：36 → 41 = +13.9% */
    await expect(page.locator('#pgTitle')).toHaveText('+13.9%');
    await expect(page.locator('#pgStats')).toContainText('3次');
    await expect(page.locator('#pgStats')).toContainText('2次');

    const lift = page.locator('.pg-lift[data-lift="chest_press"]');
    await expect(lift).toContainText('36 → 41kg · 3 次');
    await expect(lift.locator('.pg-delta')).toHaveText('+5');

    await lift.click();
    await expect(lift).toHaveAttribute('aria-expanded', 'true');
    const detail = page.locator('#pg-detail-chest_press');
    await expect(detail.locator('svg')).toBeVisible();
    await expect(detail.locator('.pg-session')).toHaveCount(3);
    await expect(detail.locator('.pg-session').first()).toContainText('38.5kg');
    await expect(detail.locator('.pg-key-dash')).toHaveCount(0);   /* 都是實際紀錄，沒有推算值 */

    await expect(page.locator('.pg-heat .pg-cell.h-full')).toHaveCount(0);  /* 只練了胸推 → 部分完成 */
    await expect(page.locator('.pg-heat .pg-cell.h-partial')).toHaveCount(3);
    await expect(page.locator('.pg-heat .pg-cell.h-today')).toHaveCount(1);
  });

  test('空資料顯示引導，不會壞掉', async ({ page }) => {
    await open(page);
    await page.click('.tabbar-btn[data-screen="progress"]');
    await expect(page.locator('#pgLifts')).toContainText('還沒有訓練紀錄');
  });

  test('打勾之後進步頁即時更新', async ({ page }) => {
    await open(page, SEED);
    await page.click('.tabbar-btn[data-screen="progress"]');
    await expect(page.locator('#pgStats')).toContainText('3次');
    await page.click('.tabbar-btn[data-screen="today"]');
    await chestSets(page).first().click();
    await page.click('.tabbar-btn[data-screen="progress"]');
    await expect(page.locator('#pgStats .stat-cell').first()).toContainText('4次');
  });

  test('進步卡是 1080×1350', async ({ page }) => {
    await open(page, SEED);
    const size = await page.evaluate(() => { const c = drawProgressCard(); return [c.width, c.height]; });
    expect(size).toEqual([1080, 1350]);
  });
});


test.describe('主題與設定', () => {
  test('跟隨系統 + 系統深色 = 完整的深色樣式', async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: 'dark', timezoneId: 'Asia/Taipei' });
    const page = await context.newPage();
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
    await page.goto('./');
    await page.evaluate(() => localStorage.setItem('rcmeta_onboarded', '1'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme-pref', 'auto');
    await page.click('.tabbar-btn[data-screen="calendar"]');
    /* 原本 auto 模式下非本月格子是米白色 rgb(238,235,230) */
    const bg = await page.locator('.cal-cell.is-other').first().evaluate(el => getComputedStyle(el).backgroundColor);
    expect(bg).not.toBe('rgb(238, 235, 230)');
    await context.close();
  });

  test('關掉組間計時器，正在倒數的也會消失', async ({ page }) => {
    await open(page);
    await chestSets(page).first().click();
    await expect(page.locator('#restTimer')).toHaveClass(/show/);
    await page.click('#settingsBtn');
    await expect(page.locator('.switch[data-pref="restTimer"]')).toHaveAttribute('aria-checked', 'true');
    await page.click('.switch[data-pref="restTimer"]');
    await expect(page.locator('.switch[data-pref="restTimer"]')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#restTimer')).not.toHaveClass(/show/);
  });

  test('匯入備份接受新的歷史紀錄 key', async ({ page }) => {
    await open(page);
    await page.click('#settingsBtn');
    const payload = { app:'RECOMP', data:{
      'recomp_set_id_2026-9-20_chest_press_1':'1',
      'recomp_log_2026-9-20_chest_press':'37.5',
      'recomp_bump_2026-9-20_chest_press':'2.5',
      'evil_key':'x',
    }};
    await page.setInputFiles('#importFileInput', { name:'b.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(payload)) });
    await expect(page.locator('#dataToolsMsg')).toContainText('已匯入 3 筆');
    expect(await stored(page, 'recomp_log_2026-9-20_chest_press')).toBe('37.5');
    expect(await stored(page, 'evil_key')).toBeNull();
  });
});


test.describe('今日畫面', () => {
  test('做完最後一組 → 完成畫面，含升重與訓練量', async ({ page }) => {
    await open(page);
    const rows = page.locator('#dpWorkout [data-ex-row]');
    const n = await rows.count();
    for(let r = 0; r < n; r++){
      await page.evaluate(i => openExercise(document.querySelectorAll('#dpWorkout [data-ex-row]')[i].dataset.exRow), r);
      const sets = rows.nth(r).locator('.set-check');
      const c = await sets.count();
      for(let i = 0; i < c; i++){
        await sets.nth(i).click();
        if(r === 0) await sets.nth(i).click();          /* 胸推全紅 → 升重 */
      }
    }
    const layer = page.locator('#finishLayer');
    await expect(layer).toBeVisible();
    await expect(page.locator('#finishSetsTotal')).toHaveText('/16 組');
    await expect(page.locator('#finishLetter')).toHaveText('A');
    await expect(page.locator('#finishBumps')).toContainText('36 → 38.5kg');
    await expect(page.locator('#sessionBar .sb-seg.is-cap')).toHaveCount(4);
    await expect(page.locator('#dpSessionCount')).toHaveText('16/16 組');
    await page.click('#finishCloseBtn');
    await expect(layer).toBeHidden();
    /* 取消一組再打回來，不會再跳一次 */
    await page.evaluate(() => { const r = document.querySelectorAll('#dpWorkout [data-ex-row]'); openExercise(r[r.length - 1].dataset.exRow); });
    const last = rows.nth(n - 1).locator('.set-check').last();
    await last.click(); await last.click();
    await page.waitForTimeout(600);
    await expect(layer).toBeHidden();
    /* Esc 也能關 */
    await page.evaluate(() => showFinish('2026-9-23'));
    await expect(layer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(layer).toBeHidden();
  });

  test('打勾後螢幕常亮，練完自動解除', async ({ page }) => {
    await page.addInitScript(() => {
      window.__wl = { req:0, rel:0 };
      Object.defineProperty(navigator, 'wakeLock', { configurable:true, value:{
        request: async () => { window.__wl.req++; return { release: async () => { window.__wl.rel++; }, addEventListener(){} }; }
      }});
    });
    await open(page);
    const rows = page.locator('#dpWorkout [data-ex-row]');
    await rows.first().locator('.set-check').first().click();
    await expect.poll(() => page.evaluate(() => window.__wl.req)).toBe(1);
    await rows.first().locator('.set-check').nth(1).click();
    expect(await page.evaluate(() => window.__wl.req)).toBe(1);      /* 不重複要求 */
    const n = await rows.count();
    for(let r = 0; r < n; r++){
      await page.evaluate(i => openExercise(document.querySelectorAll('#dpWorkout [data-ex-row]')[i].dataset.exRow), r);
      const sets = rows.nth(r).locator('.set-check:not(.done)');
      while(await sets.count()) await sets.first().click();
    }
    await expect.poll(() => page.evaluate(() => window.__wl.rel)).toBe(1);
  });

  test('計時器告訴你下一組是什麼', async ({ page }) => {
    await open(page);
    await page.locator('[data-ex-row="chest_press"] .set-check').first().click();
    await expect(page.locator('#restTimerLabel')).toContainText('第 2 組');
    await expect(page.locator('#restTimerLabel b')).toHaveText('合式胸部推舉機');
  });

  test('日期列直接跳到那一天；回到今天', async ({ page }) => {
    await open(page);
    await expect(page.locator('#dpToday')).toBeHidden();
    await page.click('#weekStrip .ws-day[data-ymd="2026-9-21"]');
    await expect(page.locator('#dpKicker')).toContainText('09/21');
    await expect(page.locator('#weekStrip .ws-day.is-selected')).toHaveAttribute('data-ymd', '2026-9-21');
    await page.click('#dpToday');
    await expect(page.locator('#dpKicker')).toContainText('今天');
  });

  test('休息日的恢復清單會存起來', async ({ page }) => {
    await open(page);
    await page.click('#dpPrev');                       /* 9/22 休 */
    await expect(page.locator('#dpTitle')).toHaveText('休息日');
    await page.click('[data-recovery="sleep"]');
    await expect(page.locator('[data-recovery="sleep"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#dpSessionCount')).toHaveText('1/3 項');
    expect(await stored(page, 'recomp_rest_2026-9-22_sleep')).toBe('1');
    await page.reload();
    await page.click('#dpPrev');
    await expect(page.locator('[data-recovery="sleep"]')).toHaveClass(/is-done/);
    /* 點「下次訓練」直接跳過去 */
    await page.click('.rest-next');
    await expect(page.locator('#dpTitle')).toContainText('A日');
  });
});


test.describe('給每個人用', () => {
  test('新使用者：引導 → 選「上下半身」→ 課表生效', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() => localStorage.clear());
    await page.goto('./');
    await expect(page.locator('#onboard')).toBeVisible();
    await page.click('#obStartBtn');
    await page.click('[data-template="ul"]');
    await expect(page.locator('#onboard')).toBeHidden();
    const plan = JSON.parse(await stored(page, 'recomp_plan'));
    expect(plan.workouts.A.name).toBe('上半身');
    /* 9/23 是週三：上下半身的週三休息；週一是上半身 */
    await expect(page.locator('#dpTitle')).toHaveText('休息日');
    await page.click('#weekStrip .ws-day[data-ymd="2026-9-21"]');
    await expect(page.locator('#dpTitle')).toHaveText('A日 上半身');
    await expect(page.locator('#dpWorkout [data-ex-row="bench_press"]')).toBeVisible();
    await expect(page.locator('#dpWorkout [data-ex-row="chest_press"]')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#onboard')).toBeHidden();
    await page.click('.tabbar-btn[data-screen="calendar"]');
    await expect(page.locator('.cal-legend')).toContainText('下半身');
  });

  test('編輯課表：改名、加動作、改成每週排程', async ({ page }) => {
    await open(page);
    await page.click('#settingsBtn');
    await page.click('#planEditBtn');
    await expect(page.locator('#planModal')).toHaveClass(/show/);
    await page.fill('.pe-workout[data-code="A"] .pe-wname', '胸肩三頭');
    await page.click('.pe-workout[data-code="A"] [data-act="add-ex"]');
    const last = page.locator('.pe-workout[data-code="A"] .pe-ex').last();
    await last.locator('[data-field="name"]').fill('啞鈴飛鳥');
    await last.locator('[data-field="sets"]').fill('4');
    await last.locator('[data-field="kgNow"]').fill('12');
    /* 原版是 31 天循環 → 改成每週，並把週三（今天）設成休息 */
    await page.click('#planBody [data-act="to-weekly"]');
    const wed = page.locator('.pe-day[data-day="2"]');
    while(!(await wed.textContent()).includes('休')) await wed.click();
    await page.click('#planSaveBtn');
    await expect(page.locator('#planModal')).not.toHaveClass(/show/);
    await expect(page.locator('#dpTitle')).toHaveText('休息日');
    const plan = JSON.parse(await stored(page, 'recomp_plan'));
    expect(plan.cycle).toHaveLength(7);
    expect(plan.workouts.A.name).toBe('胸肩三頭');
    const added = plan.workouts.A.exercises.at(-1);
    expect(added).toMatchObject({ name:'啞鈴飛鳥', sets:4 });
    expect(await stored(page, 'recomp_weight_id_' + added.id)).toBe('12');
    /* 轉成每週時保留本週原本的樣子：週一 B、週六 A */
    await page.click('#weekStrip .ws-day[data-ymd="2026-9-21"]');
    await expect(page.locator('#dpTitle')).toHaveText('B日 下肢背');
    await page.click('#weekStrip .ws-day[data-ymd="2026-9-26"]');
    await expect(page.locator('#dpTitle')).toHaveText('A日 胸肩三頭');
    await expect(page.locator('#dpWorkout [data-ex-row="' + added.id + '"] .set-check')).toHaveCount(4);
  });

  test('改排程不會改到過去的紀錄', async ({ page }) => {
    await open(page, `(() => { for(let s = 1; s <= 4; s++) localStorage.setItem('recomp_set_id_2026-9-20_chest_press_' + s, '1'); })()`);
    const before = await page.evaluate(() => exerciseHistory(exerciseById('chest_press')).map(s => s.ds));
    await page.evaluate(() => { const p = currentPlan(); p.cycle = ['B','休','休','休','休','休','休']; savePlan(p); });
    const after = await page.evaluate(() => exerciseHistory(exerciseById('chest_press')).map(s => s.ds));
    expect(after).toEqual(before);
    expect(after).toContain('2026-9-20');
  });

  test('空白的課表不能存', async ({ page }) => {
    await open(page);
    await page.click('#settingsBtn');
    await page.click('#planEditBtn');
    const names = page.locator('.pe-workout[data-code="B"] .pe-name');
    const n = await names.count();
    for(let i = 0; i < n; i++) await names.nth(i).fill('');
    await page.click('#planSaveBtn');
    await expect(page.locator('#planMsg')).toHaveText('B 日至少要有一個動作');
    await expect(page.locator('#planModal')).toHaveClass(/show/);
  });
});


test.describe('今日畫面：一次展開一個動作', () => {
  test('預設展開第一個沒做完的；做完自動換下一個；可以自己展開收起', async ({ page }) => {
    await open(page);
    const openRows = page.locator('#dpWorkout .ex-row.is-open');
    await expect(openRows).toHaveCount(1);
    await expect(openRows).toHaveAttribute('data-ex-row', 'chest_press');
    await expect(page.locator('[data-ex-row="pec_fly"] .set-check').first()).toBeHidden();
    await expect(page.locator('[data-ex-mini="pec_fly"]')).toContainText('36kg');
    const sets = chestSets(page);
    for(let i = 0; i < 4; i++) await sets.nth(i).click();
    await expect(openRows).toHaveAttribute('data-ex-row', 'chest_press');  /* 先不動：最後一組可能還要再點一下標「上限」 */
    await expect(openRows).toHaveAttribute('data-ex-row', 'pec_fly');     /* 約一秒後自動展開下一個 */
    await expect(page.locator('[data-ex-mini="chest_press"] .mini-dot.is-done')).toHaveCount(4);
    await page.click('[data-ex-toggle="ab_machine"]');
    await expect(openRows).toHaveAttribute('data-ex-row', 'ab_machine');
    await expect(page.locator('[data-ex-toggle="ab_machine"]')).toHaveAttribute('aria-expanded', 'true');
    await page.click('[data-ex-toggle="ab_machine"]');
    await expect(openRows).toHaveCount(0);
    /* 換一天再回來：回到預設 */
    await page.click('#dpPrev'); await page.click('#dpNext');
    await expect(openRows).toHaveAttribute('data-ex-row', 'pec_fly');
  });

  test('本週摘要在日期列下面，一行', async ({ page }) => {
    await open(page);
    await expect(page.locator('#weekProgressBody')).toContainText('天完成');
    const strip = await page.locator('#weekStrip').boundingBox();
    const line = await page.locator('#weekProgressBody').boundingBox();
    const workout = await page.locator('#dpWorkout').boundingBox();
    expect(line.y).toBeGreaterThan(strip.y);
    /* 手機是一欄：摘要在課表上面。寬螢幕是兩欄：摘要在左欄，課表在右欄 */
    if(page.viewportSize().width < 840) expect(line.y).toBeLessThan(workout.y);
    else expect(line.x).toBeLessThan(workout.x);
    expect(line.height).toBeLessThan(40);
  });
});


test.describe('版面', () => {
  test('上列與內容共用同一條左邊界', async ({ page }) => {
    await open(page);
    const logo = await page.locator('.wordmark').boundingBox();
    const title = await page.locator('#dpTitle').boundingBox();
    expect(Math.abs(logo.x - title.x)).toBeLessThan(1.5);
  });

  test('月曆：格子在動作按鈕之前', async ({ page }) => {
    await open(page);
    await page.click('.tabbar-btn[data-screen="calendar"]');
    const grid = await page.locator('#calGrid').boundingBox();
    const actions = await page.locator('#weekReportBtn').boundingBox();
    expect(grid.y).toBeLessThan(actions.y);
  });

  test('文字大小只放大文字，最大兩倍，會存起來；並排的東西不會跑出畫面', async ({ page }) => {
    await open(page);
    const sizes = () => page.evaluate(() => ({
      text: parseFloat(getComputedStyle(document.querySelector('#dpMeta')).fontSize),
      tab: parseFloat(getComputedStyle(document.querySelector('.tabbar-btn span')).fontSize),
      icon: document.querySelector('#settingsBtn').getBoundingClientRect().width,
      gutter: parseFloat(getComputedStyle(document.querySelector('#screenToday .screen-inner')).paddingLeft),
    }));
    const before = await sizes();
    await page.click('#settingsBtn');
    await page.click('#settingsList [data-textsize="2"]');
    expect(await stored(page, 'rcmeta_textsize')).toBe('2');
    await page.keyboard.press('Escape');
    await page.reload();
    const after = await sizes();
    expect(after.text).toBeCloseTo(before.text * 2, 0);
    /* 分頁列、圖示按鈕、邊距都不跟著放大 */
    expect(after.tab).toBe(before.tab);
    expect(after.icon).toBe(before.icon);
    expect(after.gutter).toBe(before.gutter);
    expect(await page.evaluate(() => document.documentElement.style.zoom)).toBe('');
    for(const s of ['today', 'calendar', 'progress', 'weight']){
      await page.click(`.tabbar-btn[data-screen="${s}"]`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), s).toBe(true);
    }
  });

  test('舊版存的文字大小（整頁縮放 1.2）會對應到新的級距', async ({ page }) => {
    await open(page, () => localStorage.setItem('rcmeta_textsize', '1.2'));
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--ts'))).toBe('1.5');
    await page.click('#settingsBtn');
    await expect(page.locator('#settingsList [data-textsize="1.5"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('設定：每次加重量收在可展開的區塊裡', async ({ page }) => {
    await open(page);
    await page.click('#settingsBtn');
    await expect(page.locator('.increment-input').first()).toBeHidden();
    await page.click('.settings-more summary');
    await expect(page.locator('.increment-input').first()).toBeVisible();
  });
});


test.describe('無障礙', () => {
  /* 可點的東西至少 48×48（可點範圍可以用 ::after 往外延伸） */
  const tooSmall = (page, scope) => page.evaluate(scope => {
    const out = [];
    document.querySelectorAll('button, a[href], input:not([type=file]), summary, [role=button], [role=radio], [role=switch]').forEach(el => {
      if(scope && !el.closest(scope)) return;
      const r = el.getBoundingClientRect();
      if(!r.width || !r.height || getComputedStyle(el).visibility === 'hidden' || el.closest('[hidden]')) return;
      const a = getComputedStyle(el, '::after'); let w = r.width, h = r.height;
      if(a.content !== 'none' && a.position === 'absolute'){ const g = k => Math.min(0, parseFloat(a[k]) || 0); w -= g('left') + g('right'); h = Math.max(h, parseFloat(a.height) || 0) - g('top') - g('bottom'); }
      if(w < 47.5 || h < 47.5) out.push(`${el.id || el.className || el.tagName} ${Math.round(w)}x${Math.round(h)}`);
    });
    return [...new Set(out)];
  }, scope);

  test('每個畫面的觸控目標都夠大', async ({ page }, info) => {
    test.skip(info.project.name !== 'iphone', '以手機尺寸為準');
    await page.route(/unpkg\.com/, r => r.fulfill({ contentType:'text/css', body:'.ph{display:inline-block;width:1em;height:1em}' }));
    await open(page);
    expect(await tooSmall(page, '#screenToday'), 'today').toEqual([]);
    expect(await tooSmall(page, '.app-bar'), 'app bar').toEqual([]);
    await page.click('#condCard .cond-open');
    await page.click('#condCard [data-cond="s"][data-v="2"]');
    expect(await tooSmall(page, '#condCard'), 'check-in').toEqual([]);
    for(const s of ['calendar', 'progress', 'weight']){
      await page.click(`.tabbar-btn[data-screen="${s}"]`);
      expect(await tooSmall(page, '.screen.is-active'), s).toEqual([]);
    }
    await page.click('#settingsBtn');
    await page.click('.settings-more summary');
    expect(await tooSmall(page, '#settingsModal'), 'settings').toEqual([]);
  });

  test('彈窗開著時背景不可操作；關掉後恢復', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => document.querySelector('.app-main').inert)).toBe(false);
    await page.click('#settingsBtn');
    await expect.poll(() => page.evaluate(() => document.querySelector('.app-main').inert)).toBe(true);
    await expect(page.locator('#settingsCloseBtn')).toHaveAttribute('aria-label', '關閉');
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => document.querySelector('.tabbar').inert)).toBe(false);
  });

  test('視窗關閉後焦點回到打開它的按鈕；關著的視窗 Tab 不會走進去', async ({ page }) => {
    await open(page);
    const active = () => page.evaluate(() => document.activeElement && document.activeElement.id);
    for(const [trigger, inside] of [['#settingsBtn', '#settingsModal'], ['#searchOpenBtn', '#searchDrawer']]){
      await page.focus(trigger);
      await page.keyboard.press('Enter');
      await expect.poll(() => page.evaluate(s => !!document.activeElement.closest(s), inside)).toBe(true);
      await page.keyboard.press('Escape');
      await expect.poll(active).toBe(trigger.slice(1));
    }
    /* 從設定打開課表：關掉課表後回到最初的設定按鈕 */
    await page.click('#settingsBtn');
    await page.click('#planEditBtn');
    await expect(page.locator('#planModal')).toHaveClass(/show/);
    await page.keyboard.press('Escape');
    await expect.poll(active).toBe('settingsBtn');
    /* 全部關著的時候，一路 Tab 都不會落在視窗裡 */
    await expect(page.locator('#planModal')).toBeHidden();   // 等淡出結束（visibility 延後 0.2 秒才隱藏）
    for(let i = 0; i < 40; i++){
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement.closest('.modal, #searchDrawer')), 'tab ' + i).toBe(false);
    }
  });

  test('Escape 一次只關最上面一層', async ({ page }) => {
    await open(page);
    await page.click('.tabbar-btn[data-screen="calendar"]');
    await page.click('#exportCalBtn');
    await expect(page.locator('#exportCalModal')).toHaveClass(/show/);
    await page.evaluate(() => document.getElementById('settingsModal').classList.add('show'));
    await page.keyboard.press('Escape');
    const open2 = await page.evaluate(() => [...document.querySelectorAll('.modal.show')].map(m => m.id));
    expect(open2.length).toBe(1);
  });

  test('分頁列：手機在底部，600 以上移到左側，方向鍵可以切換', async ({ page }, info) => {
    await open(page);
    const nav = await page.locator('.tabbar').boundingBox();
    const vp = page.viewportSize();
    if(vp.width >= 600){
      expect(nav.height).toBeGreaterThan(nav.width);
      expect(nav.x).toBeLessThan(40);
      /* 在畫面左邊，DOM 裡也排在內容前面 */
      expect(await page.evaluate(() => !!(document.querySelector('.tabbar').compareDocumentPosition(document.querySelector('.app-main')) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    }else{
      expect(nav.width).toBeGreaterThan(nav.height);
      expect(nav.y).toBeGreaterThan(vp.height / 2);
    }
    await page.focus('#tab-today');
    await page.keyboard.press(vp.width >= 600 ? 'ArrowDown' : 'ArrowRight');
    await expect(page.locator('#tab-calendar')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#screenCalendar')).toBeVisible();
  });

  test('每個畫面只有一個 h1，區塊標題是 h2 層級', async ({ page }) => {
    await open(page);
    for(const s of ['today', 'calendar', 'progress', 'weight']){
      await page.click(`.tabbar-btn[data-screen="${s}"]`);
      expect(await page.locator('.screen.is-active h1').count(), s).toBe(1);
      expect(await page.locator('.screen.is-active [role=heading][aria-level="2"]').count(), s).toBeGreaterThan(0);
      await expect(page.locator(`#tab-${s}`)).toHaveAttribute('aria-controls', /^screen/);
    }
  });

  test('寬螢幕：今日分成兩欄，課表在右邊', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', '只在桌面尺寸檢查');
    await open(page);
    const title = await page.locator('#dpTitle').boundingBox();
    const workout = await page.locator('#dpWorkout').boundingBox();
    expect(workout.x).toBeGreaterThan(title.x + 200);
    expect(Math.abs(workout.y - title.y)).toBeLessThan(120);
  });
});


test.describe('今日狀況', () => {
  const answer = async (page, { s, parts = [], sl, e }) => {
    if(await page.locator('#condCard .cond-open').count()) await page.click('#condCard .cond-open');
    if(s !== undefined) await page.click(`#condCard [data-cond="s"][data-v="${s}"]`);
    for(const m of parts) await page.click(`#condCard [data-cond-part="${m}"]`);
    if(sl !== undefined) await page.click(`#condCard [data-cond="sl"][data-v="${sl}"]`);
    if(e !== undefined) await page.click(`#condCard [data-cond="e"][data-v="${e}"]`);
    await page.click('#condCard [data-cond-act="done"]');
  };

  test('今天會主動詢問；回答後存起來並給建議', async ({ page }) => {
    await open(page);
    await expect(page.locator('#condCard .cond-open')).toContainText('今天狀況如何？');
    await expect(page.locator('#condCard [data-cond]')).toHaveCount(0);      /* 預設只佔一行，點了才展開問卷 */
    await page.click('#condCard .cond-open');
    await expect(page.locator('#condCard .cond-parts')).toBeHidden();
    await page.click('#condCard [data-cond="s"][data-v="3"]');
    await expect(page.locator('#condCard .cond-parts')).toBeVisible();   /* 有痠才問哪裡痠 */
    await answer(page, { parts:['chest'], sl:1, e:1 });
    expect(JSON.parse(await stored(page, 'recomp_cond_2026-9-23'))).toEqual({ s:3, p:['chest'], sl:1, e:1 });
    const card = page.locator('#condCard');
    await expect(card).toContainText('很痠 · 胸');
    /* 9/23 是 A 日：胸推與蝴蝶機會練到胸 */
    await expect(card.locator('.cond-advice')).toContainText('胸還很痠，今天會練到（合式胸部推舉機、蝴蝶機）');
    await expect(card.locator('[data-cond-act="deload-on"]')).toBeVisible();
    await page.reload();
    await expect(page.locator('#condCard')).toContainText('今日狀況');
    await expect(page.locator('#condCard [data-cond]')).toHaveCount(0);   /* 回答過就收成摘要 */
  });

  test('痠的不是今天要練的部位，就不建議減量', async ({ page }) => {
    await open(page);
    await answer(page, { s:3, parts:['leg'], sl:2, e:2 });
    await expect(page.locator('#condCard .cond-advice')).toHaveCount(0);     /* 沒有要你決定的事，就只有一行摘要 */
    await page.click('#condCard .cond-row');
    await expect(page.locator('#condCard .cond-advice')).toContainText('痠的是腿，今天練不到那裡');
    await expect(page.locator('#condCard [data-cond-act="deload-on"]')).toHaveCount(0);
  });

  test('睡不到 6 小時 → 今天減量 10%：只減當天，不升重，不改之後的重量', async ({ page }) => {
    await open(page);
    await answer(page, { s:0, sl:0, e:1 });
    await expect(page.locator('#condCard .cond-advice')).toContainText('睡眠不到 6 小時');
    await page.click('#condCard [data-cond-act="deload-on"]');
    expect(await stored(page, 'recomp_deload_2026-9-23')).toBe('10');
    /* 36 × 0.9 = 32.4 → 取到 0.5 = 32.5 */
    await expect(page.locator('[data-edit-weight="chest_press"]')).toHaveText('32.5kg');
    await expect(page.locator('[data-ex-weight="chest_press"] .deload-badge')).toHaveText('−10%');
    const sets = chestSets(page);
    for(let i = 0; i < 4; i++){ await sets.nth(i).click(); await sets.nth(i).click(); }   /* 全部達上限 */
    expect(await stored(page, 'recomp_log_2026-9-23_chest_press')).toBe('32.5');
    expect(await stored(page, 'recomp_weight_id_chest_press')).toBeNull();     /* 還是預設的 36，沒被升重也沒被改小 */
    expect(await stored(page, 'recomp_bump_2026-9-23_chest_press')).toBe('0');
    const h = await page.evaluate(() => exerciseHistory(exerciseById('chest_press')).map(s => [s.kg, s.work, s.bump]));
    expect(h).toEqual([[32.5, 36, 0]]);
    /* 取消減量：已經做完的動作保留紀錄，還沒開始的回到原本的重量 */
    await page.click('#condCard [data-cond-act="deload-off"]');
    await expect(page.locator('[data-edit-weight="chest_press"]')).toHaveText('32.5kg');
    await expect(page.locator('[data-edit-weight="pec_fly"]')).toHaveText('36kg');
    await expect(page.locator('[data-ex-mini="pec_fly"]')).toContainText('36kg');
  });

  test('減量日不會弄亂更早的推算重量與「上次」', async ({ page }) => {
    await open(page, `(() => {
      const [d1, d2] = ${PAST_A_DAYS(2)};
      const set = (d, v) => { for(let s = 1; s <= 4; s++) localStorage.setItem('recomp_set_id_' + d + '_chest_press_' + s, v); };
      set(d1, '1'); set(d2, '1');
      localStorage.setItem('recomp_deload_' + d2, '10');
      localStorage.setItem('recomp_log_' + d2 + '_chest_press', '32.5');
    })()`);
    const h = await page.evaluate(() => exerciseHistory(exerciseById('chest_press')).map(s => [s.kg, s.work]));
    expect(h).toEqual([[36, 36], [32.5, 36]]);
    /* 今天 36kg 跟上次「正常」的 36 一樣，不該顯示進步箭頭 */
    await expect(page.locator('[data-ex-row="chest_press"] .ex-last')).not.toHaveClass(/is-better/);
  });

  test('休息日也能回答；可略過、補記、修改', async ({ page }) => {
    await open(page);
    await page.click('#condCard .cond-open');
    await page.click('#condCard [data-cond-act="skip"]');
    await expect(page.locator('#condCard .cond-open')).toContainText('今天狀況如何？');
    await page.click('#dpPrev');                                   /* 9/22 休 */
    await expect(page.locator('#condCard .cond-open')).toContainText('補記這天的狀況');
    await page.click('#condCard .cond-open');
    await answer(page, { s:2, parts:['back'], sl:0 });
    await page.click('#condCard .cond-row');
    await expect(page.locator('#condCard .cond-advice')).toContainText('今天是休息日，正好讓痠痛恢復');
    await page.click('#condCard [data-cond-act="edit"]');
    await page.click('#condCard [data-cond="s"][data-v="0"]');
    await page.click('#condCard [data-cond-act="done"]');
    expect(JSON.parse(await stored(page, 'recomp_cond_2026-9-22'))).toEqual({ s:0, p:[], sl:0, e:null });
    /* 未來的日子不問 */
    await page.click('#dpNext'); await page.click('#dpNext');
    await expect(page.locator('#condCard')).toBeHidden();
  });

  test('設定可以關掉；進步頁與週報看得到紀錄；備份匯入認得', async ({ page }) => {
    await open(page, `(() => {
      localStorage.setItem('recomp_cond_2026-9-21', JSON.stringify({ s:3, p:['leg'], sl:0, e:0 }));
      localStorage.setItem('recomp_cond_2026-9-22', JSON.stringify({ s:2, p:['leg','back'], sl:2, e:1 }));
      localStorage.setItem('recomp_deload_2026-9-21', '10');
    })()`);
    await page.click('.tabbar-btn[data-screen="progress"]');
    await expect(page.locator('#pgCond .cd-cell.sore-3')).toHaveCount(1);
    await expect(page.locator('#pgCond .cd-sum')).toContainText('最常痠 腿');
    expect(await page.evaluate(() => buildWeeklyReportText(0))).toContain('狀況：痠痛明顯 2 天 · 睡不足 1 天 · 減量 1 天');
    await page.click('#settingsBtn');
    await page.click('.switch[data-pref="condCheck"]');
    await page.keyboard.press('Escape');
    await page.click('.tabbar-btn[data-screen="today"]');
    await expect(page.locator('#condCard')).toBeHidden();
    await page.click('#settingsBtn');
    const payload = { app:'RECOMP', data:{ 'recomp_cond_2026-9-20':'{"s":1,"p":[],"sl":1,"e":1}', 'recomp_deload_2026-9-20':'10' } };
    await page.setInputFiles('#importFileInput', { name:'b.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(payload)) });
    await expect(page.locator('#dataToolsMsg')).toContainText('已匯入 2 筆');
  });

  test('自訂動作用名稱判斷部位', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => [
      exerciseMuscles({ id:'ex_1', name:'啞鈴飛鳥' }), exerciseMuscles({ id:'ex_2', name:'Goblet squat' }),
      exerciseMuscles({ id:'ex_3', name:'引體向上' }), exerciseMuscles({ id:'ex_4', name:'什麼都不是' }),
    ])).toEqual([['chest'], ['leg'], ['back'], []]);
  });
});


test.describe('升級安全', () => {
  /* fixtures/v3.2.0-storage.json：用真正的 v3.2.0（commit 40c98ad）在瀏覽器裡
     操作出來的 localStorage —— 三個月的打勾、體重、手動改過的重量、偏好設定。
     舊紀錄只存在使用者手機裡，升級絕對不能動到任何一筆。 */
  const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/v3.2.0-storage.json'), 'utf8'));
  const load = `(() => { const d = ${JSON.stringify(FIXTURE.data)}; for(const k in d) localStorage.setItem(k, d[k]); })()`;
  const dump = page => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
  const records = obj => Object.fromEntries(Object.entries(obj).filter(([k]) => k.startsWith('recomp_')));

  test('打開新版、逛過每一頁，舊紀錄一筆都沒變', async ({ page }) => {
    await open(page, load);
    for(const s of ['calendar', 'progress', 'weight', 'today']) await page.click(`.tabbar-btn[data-screen="${s}"]`);
    await page.click('#searchOpenBtn'); await page.keyboard.press('Escape');
    await page.click('#settingsBtn'); await page.keyboard.press('Escape');
    expect(records(await dump(page))).toEqual(records(FIXTURE.data));
  });

  test('新版讀得懂舊資料，而且不會跳出新使用者引導', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(load);
    await page.goto('./');
    await expect(page.locator('#onboard')).toBeHidden();
    await expect(page.locator('#dpTitle')).toHaveText('A日 上肢推');
    await page.click('.tabbar-btn[data-screen="weight"]');
    await expect(page.locator('#bwStatsRow .stat-cell-val').first()).toHaveText('75.8kg');
    await page.click('.tabbar-btn[data-screen="progress"]');
    await expect(page.locator('#pgTitle')).toHaveText(/^\+\d/);
    await expect(page.locator('.pg-lift[data-lift="triceps_press"] .pg-lift-meta')).toContainText('45kg');
    /* 深淺色改成一律跟隨系統：舊的手動設定不再套用（紀錄本身不動） */
    await expect(page.locator('html')).toHaveAttribute('data-theme-pref', 'auto');
  });

  test('在新版打勾，只會新增紀錄，不會改到其他天', async ({ page }) => {
    await open(page, load);
    const todayKey = 'recomp_set_id_2026-9-23_pec_fly_1';
    const orig = records(FIXTURE.data);
    const beforeToday = orig[todayKey] ?? null;
    await openRow(page, 'pec_fly');
    await page.locator('[data-ex-row="pec_fly"] .set-check').first().click();
    const now = records(await dump(page));
    for(const [k, v] of Object.entries(orig)){
      if(k === todayKey) continue;
      expect(now[k], k).toBe(v);
    }
    expect(now[todayKey]).not.toBe(beforeToday);
  });
});


test('捷徑網址直接打開指定分頁', async ({ page }) => {
  await open(page);
  await page.goto('./?screen=progress');
  await expect(page.locator('#screenProgress')).toBeVisible();
  await expect(page.locator('.tabbar-btn[data-screen="progress"]')).toHaveAttribute('aria-selected', 'true');
});

test('每個分頁都能正常切換', async ({ page }) => {
  await open(page);
  for(const name of ['calendar', 'progress', 'weight', 'today']){
    await page.click(`.tabbar-btn[data-screen="${name}"]`);
    await expect(page.locator(`.tabbar-btn[data-screen="${name}"]`)).toHaveAttribute('aria-selected', 'true');
  }
});

test.describe('English', () => {
  /* 在頁面上找還沒翻到的中文：文字、aria-label、placeholder、title、alt。
     使用者自己輸入的東西（input 值）不算。 */
  const leftoverChinese = page => page.evaluate(() => {
    const C = /[一-鿿]/, out = [];
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n; while((n = tw.nextNode())){
      const p = n.parentElement;
      if(p && !p.closest('script,style,[data-i18n-skip]') && C.test(n.nodeValue)) out.push(n.nodeValue.trim());
    }
    document.querySelectorAll('[aria-label],[placeholder],[title],[alt]').forEach(el => {
      if(el.closest('[data-i18n-skip]')) return;
      for(const a of ['aria-label', 'placeholder', 'title', 'alt']){ const v = el.getAttribute(a); if(v && C.test(v)) out.push(`${a}: ${v}`); }
    });
    return [...new Set(out)];
  });

  test.use({ locale: 'en-US' });

  test('新的英文使用者：整個 app 都是英文，課表也存英文名稱', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() => localStorage.clear());
    await page.goto('./');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('#obStartBtn')).toContainText('Pick a program');
    await page.click('#obStartBtn');
    await page.click('[data-template="ul"]');
    await expect(page.locator('#dpTitle')).toHaveText(/^Day [AB] · (Upper|Lower) body$|^Rest day$/);
    const plan = JSON.parse(await stored(page, 'recomp_plan'));
    expect(plan.workouts.A.name).toBe('Upper body');
    expect(plan.workouts.A.exercises[0].name).toBe('Barbell bench press');
    for(const s of ['calendar', 'progress', 'weight', 'today']){
      await page.click(`.tabbar-btn[data-screen="${s}"]`);
      expect(await leftoverChinese(page), s).toEqual([]);
    }
    await page.click('#settingsBtn');
    expect(await leftoverChinese(page), 'settings').toEqual([]);
  });

  test('舊資料在英文模式下每一頁都翻好', async ({ page }) => {
    const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/v3.2.0-storage.json'), 'utf8'));
    await page.goto('./');
    await page.evaluate(d => { localStorage.clear(); for(const k in d) localStorage.setItem(k, d[k]); localStorage.setItem('rcmeta_lang', 'en'); }, FIXTURE.data);
    await page.goto('./');
    await expect(page.locator('#dpTitle')).toHaveText('Day A · Upper push');
    await chestSets(page).first().click();
    expect(await leftoverChinese(page), 'today').toEqual([]);
    /* 今日狀況：表單、摘要、建議、減量 */
    await page.click('#condCard .cond-open');
    await page.click('#condCard [data-cond="s"][data-v="3"]');
    await page.click('#condCard [data-cond-part="chest"]');
    await page.click('#condCard [data-cond="sl"][data-v="0"]');
    await page.click('#condCard [data-cond="e"][data-v="0"]');
    expect(await leftoverChinese(page), 'check-in form').toEqual([]);
    await page.click('#condCard [data-cond-act="done"]');
    await expect(page.locator('#condCard .cond-advice')).toContainText('Chest: still very sore');
    await page.click('#condCard [data-cond-act="deload-on"]');
    await page.click('#condCard .cond-row');
    expect(await leftoverChinese(page), 'check-in summary').toEqual([]);
    for(const s of ['calendar', 'progress', 'weight']){
      await page.click(`.tabbar-btn[data-screen="${s}"]`);
      expect(await leftoverChinese(page), s).toEqual([]);
    }
    await page.click('.tabbar-btn[data-screen="calendar"]');
    await page.click('#weekReportBtn');
    expect(await leftoverChinese(page), 'weekly').toEqual([]);
    await page.click('#weeklyCloseBtn');
    await page.click('#searchOpenBtn');
    expect(await leftoverChinese(page), 'search').toEqual([]);
  });

  test('原本就在用的人，手機語言是英文也維持中文', async ({ page }) => {
    await open(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hant');
    await expect(page.locator('#dpTitle')).toHaveText('A日 上肢推');
  });

  test('設定裡切換語言，清除紀錄之後也不會跑掉', async ({ page }) => {
    await open(page);
    await page.click('#settingsBtn');
    await page.click('#settingsModal .lang-switch [data-lang="en"]');
    await expect(page.locator('#dpTitle')).toHaveText('Day A · Upper push');
    await page.evaluate(() => { for(const k of Object.keys(localStorage)) if(k.startsWith('recomp_')) localStorage.removeItem(k); });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('英文的訓練卡與進步卡上沒有中文', async ({ page }) => {
    await open(page, () => localStorage.setItem('rcmeta_lang', 'en'));
    await chestSets(page).first().click();
    const drawn = await page.evaluate(() => {
      const seen = [], P = CanvasRenderingContext2D.prototype, f = P.fillText;
      P.fillText = function(t, ...r){ seen.push(tr(t)); return f.call(this, t, ...r); };
      drawTrainingCard(); drawProgressCard(); drawCalendarToCanvas();
      P.fillText = f;
      return seen;
    });
    expect(drawn.filter(t => /[一-鿿]/.test(t))).toEqual([]);
  });
});
