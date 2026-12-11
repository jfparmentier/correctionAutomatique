/* Export through the exam card, then restore the workspace under test. */
async function downloadExamBackup(page) {
  const state = await page.evaluate(() => {
    const visible = element => element.getClientRects().length > 0;
    const step = document.querySelector('.sidebar-step.active')?.dataset.examStep;
    const pagination = { grading: ['gradingPage', 20], identities: ['identityPage', 40], results: ['resultsPage', 20] }[step];
    const start = pagination && Number(document.getElementById(pagination[0]).textContent.match(/^\d+/)?.[0]);
    return {
      id: document.getElementById('editorView').dataset.examId, step,
      zone: document.querySelector('#zoneList .zone-item.active')?.dataset.zone,
      batch: document.querySelector('#batchList button.active')?.dataset.batchId,
      copy: visible(document.getElementById('copySelect')) ? document.getElementById('copySelect').value : null,
      copyPage: Number(document.getElementById('copyPageLabel').textContent.match(/Page (\d+)/)?.[1]) || 1,
      groupingOpen: document.getElementById('batchGrouping').open,
      controls: [...document.querySelectorAll('#editorView select,#editorView input[type="search"]')].filter(element => element.id && visible(element)).map(element => ({ id: element.id, value: element.value, select: element.tagName === 'SELECT' })),
      page: start ? Math.floor((start - 1) / pagination[1]) : 0
    };
  });
  const idle = () => page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
  await page.locator('#libraryButton').click(); await idle();
  const card = page.locator(`.exam-card[data-exam-id="${state.id}"]`);
  const pending = page.waitForEvent('download'); await card.locator('.exam-export').click();
  const download = await pending; await idle();
  await card.locator('.exam-card-open').click(); await idle();
  if (state.step === 'configuration' && state.zone) {
    await page.locator(`#zoneList [data-zone="${state.zone}"]`).click(); await idle();
  }
  if (state.step === 'copies' && state.batch) {
    await page.locator(`#batchList [data-batch-id="${state.batch}"]`).click(); await idle();
    if (state.groupingOpen) await page.locator('#batchGrouping summary').click();
    if (state.copy !== null) {
      await page.locator('#copyCards .copy-card').nth(Number(state.copy)).click(); await idle();
      for (let index = 1; index < state.copyPage; index++) { await page.locator('#nextCopyPage').click(); await idle(); }
    }
  }
  for (const control of state.controls) {
    const target = page.locator(`#${control.id}`);
    if (!await target.isVisible() || await target.isDisabled() || await target.inputValue() === control.value) continue;
    if (control.select) {
      if (await target.locator('option').evaluateAll((options, value) => options.some(option => option.value === value), control.value)) await target.selectOption(control.value);
    } else await target.fill(control.value);
    await idle();
  }
  const next = { grading: 'gradingNext', identities: 'identityNext', results: 'resultsNext' }[state.step];
  for (let index = 0; next && index < state.page; index++) { await page.locator(`#${next}`).click(); await idle(); }
  return download;
}
async function renameCurrentExam(page, title) {
  const id = await page.locator('#editorView').getAttribute('data-exam-id');
  const zone = await page.evaluate(() => document.querySelector('#zoneList .zone-item.active')?.dataset.zone || null);
  const idle = () => page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
  await page.locator('#libraryButton').click(); await idle();
  const card = page.locator(`.exam-card[data-exam-id="${id}"]`);
  await card.locator('.exam-rename').click(); await page.locator('#renameExamTitle').fill(title); await page.locator('#renameExamSubmit').click(); await idle();
  await card.locator('.exam-card-open').click(); await idle();
  if (zone && await page.locator('#configurationContent').isVisible()) { await page.locator(`#zoneList [data-zone="${zone}"]`).click(); await idle(); }
}
module.exports = { downloadExamBackup, renameCurrentExam };
