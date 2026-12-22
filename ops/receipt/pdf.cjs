'use strict';
// HTMLをPDFにする。ページの中のスクリプトは動かさず、外への通信は止める。
const { chromium } = require('playwright-core');

async function createPdf(options = { channel: 'msedge' }) {
  const browser = await chromium.launch(options);
  const render = async (html) => {
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    try {
      const page = await context.newPage();
      await page.route('**/*', (route) => route.abort());
      await page.setContent(html);
      return await page.pdf({ format: 'A4', margin: { top: '15mm', bottom: '15mm', left: '12mm', right: '12mm' } });
    } finally { await context.close(); }
  };
  return { render, close: () => browser.close() };
}

module.exports = { createPdf };
