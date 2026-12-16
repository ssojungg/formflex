const chromium = require('@sparticuz/chromium'); //chrome 오픈소스 브라우저 실행 엔진(람다 환경용)
const puppeteer = require('puppeteer-core'); //브라우저를 코드로 조종하는 도구 
const nodemailer = require('nodemailer');
const { Survey, User } = require('../models');
const { COOKIE_NAME, signReportToken } = require('../utils/auth');

const FRONTEND_URL = process.env.FRONTEND_URL;

// 단계별 소요 시간(ms)을 재서 한 줄 로그로 남긴다. CloudWatch Logs Insights에서 [PDF_TIMING] 으로 집계.
const createTimer = () => {
  const start = Date.now();
  let last = start;
  const phases = {};
  return {
    lap(name) {
      const now = Date.now();
      phases[name] = now - last;
      last = now;
    },
    total: () => Date.now() - start,
    phases,
  };
};

const generatePdfWithPuppeteer = async (surveyId, owner, timer = createTimer()) => {
  let browser = null;
  try {
    const executablePath = await chromium.executablePath();
    browser = await puppeteer.launch({
      args: [
        ...chromium.args,
        '--disable-dev-shm-usage',
        '--no-zygote',
      ],
      defaultViewport: { width: 1280, height: 900 },
      executablePath,
      headless: chromium.headless,
      ignoreHTTPSErrors: true,
    });
    timer.lap('launch');

    const page = await browser.newPage();

    // 0. 결과 API(/results, /list)는 설문 주인만 부를 수 있다 → 주인 이름으로 5분짜리 로그인 쿠키를 넣는다.
    //    서버 안에서 만들어 이 브라우저에만 넣고 버린다. 화면은 같은 주소(/api)로 API 를 부르니 이 쿠키가 붙는다.
    const reportCookie = {
      name: COOKIE_NAME,
      value: signReportToken(owner.id),
      domain: new URL(FRONTEND_URL).hostname,
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    };
    if (typeof browser.setCookie === 'function') await browser.setCookie(reportCookie);
    else await page.setCookie(reportCookie);

    // 1. 결과 페이지가 뜨기 전에 sessionStorage에 auth 주입 (zustand persist 형식, ProtectedRoute 통과용)
    //    예전에는 로그인 페이지를 한 번 열어 도메인을 확보했지만, 문서 생성 시점에 주입하면 그 왕복이 필요 없다.
    await page.evaluateOnNewDocument(
      (authState) => {
        try {
          sessionStorage.setItem('auth', JSON.stringify({ state: authState, version: 0 }));
        } catch {
          // about:blank 등 sessionStorage가 없는 문서
        }
      },
      {
        userId: owner.id,
        isLoggedIn: true,
        userName: owner.name,
        userEmail: owner.email,
      },
    );

    // 2. 분석 결과 페이지로 이동
    await page.goto(`${FRONTEND_URL}/result?id=${surveyId}`, {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    timer.lap('resultPage');

    // 3. 결과 페이지가 API 응답을 받아 화면을 다 그리면 data-report-ready 를 단다. 그 신호만 기다린다.
    //    (예전: 결과 페이지에 거의 없는 .apexcharts-canvas 를 12초 기다린 뒤 3초+2초 고정 대기 → 매번 17초 낭비)
    timer.phases.ready = await page
      .waitForSelector('[data-report-ready="true"]', { timeout: 15000 })
      .then(() => true)
      .catch(() => false);
    timer.lap('dataReady');
    // 신호가 안 오면(로그인 풀림, API 실패, 응답 0건 등) 빈 화면을 PDF로 보내지 않고 실패시킨다.
    // 비동기 모드에선 SQS가 다시 시도하고, 3번 실패하면 DLQ로 옮겨 사람이 볼 수 있게 남긴다.
    if (!timer.phases.ready) {
      throw new Error(`결과 페이지 준비 신호(data-report-ready)를 15초 안에 받지 못했습니다: surveyId=${surveyId}`);
    }

    // 4. 이미지·폰트 로딩 마무리
    await page.waitForNetworkIdle({ idleTime: 300, timeout: 5000 }).catch(() => {});
    await page.evaluate(() => document.fonts.ready);
    timer.lap('assetsIdle');

    // 5. 응답이 이틀 이상 쌓여 추이 차트가 있을 때만 애니메이션이 끝날 때까지 짧게 기다린다
    timer.phases.chartFound = !!(await page.$('.apexcharts-canvas'));
    if (timer.phases.chartFound) await new Promise((r) => setTimeout(r, 800));
    timer.lap('chartSettle');

    // 6. PDF 변환 (A4, 배경색 포함)
    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' },
    });
    timer.lap('pdfRender');

    return pdfBuffer;
  } finally {
    if (browser) await browser.close();
    timer.lap('browserClose');
  }
};

const sendPdfReportEmail = async (surveyId, toEmail) => {
  const survey = await Survey.findByPk(surveyId);
  if (!survey) throw new Error('설문을 찾을 수 없습니다.');

  const owner = await User.findByPk(survey.userId, {
    attributes: ['id', 'name', 'email'],
  });
  if (!owner) throw new Error('설문 소유자를 찾을 수 없습니다.');

  const timer = createTimer();
  const pdfBuffer = await generatePdfWithPuppeteer(surveyId, owner, timer);
  const logTiming = () =>
    console.log(`[PDF_TIMING] ${JSON.stringify({ surveyId: Number(surveyId), ...timer.phases, total: timer.total(), pdfBytes: pdfBuffer.length })}`);

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      type: 'OAuth2',
      user: process.env.GMAIL_OAUTH_USER,
      clientId: process.env.GMAIL_OAUTH_CLIENT_ID,
      clientSecret: process.env.GMAIL_OAUTH_CLIENT_SECRET,
      refreshToken: process.env.GMAIL_OAUTH_REFRESH_TOKEN,
    },
  });

  await transporter.sendMail({
    from: `"FormFlex" <${process.env.EMAIL}>`,
    to: toEmail,
    subject: `[FormFlex] 설문 분석 리포트 - ${survey.title}`,
    html: `
      <div style="margin:0;padding:0;background-color:#f5f6fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;">
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f5f6fa;padding:48px 20px;">
          <tr>
            <td align="center">
              <table width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">

                <tr>
                  <td style="background:linear-gradient(135deg,#918DCA 0%,#A3C9F0 100%);padding:28px 40px;border-radius:14px 14px 0 0;text-align:center;">
                    <span style="font-size:22px;font-weight:700;color:#ffffff;letter-spacing:-0.3px;">FormFlex</span>
                  </td>
                </tr>

                <tr>
                  <td style="background-color:#ffffff;padding:44px 48px 36px;border-radius:0 0 14px 14px;">
                    <p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#918DCA;text-align:center;text-transform:uppercase;letter-spacing:1px;">GOAL ACHIEVED</p>
                    <h1 style="margin:0 0 8px;font-size:24px;font-weight:700;color:#1c1c2e;text-align:center;line-height:1.3;">응답 목표 달성!</h1>
                    <p style="margin:0 0 28px;font-size:14px;color:#999;text-align:center;">분석 리포트가 준비되었습니다</p>

                    <table width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td style="background:linear-gradient(135deg,#f0effe,#eaf4ff);border-radius:10px;padding:22px 24px;text-align:center;">
                          <p style="margin:0 0 4px;font-size:13px;color:#999;">설문 제목</p>
                          <p style="margin:0;font-size:16px;font-weight:600;color:#1c1c2e;">${survey.title}</p>
                        </td>
                      </tr>
                    </table>

                    <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:24px;">
                      <tr>
                        <td style="border-left:3px solid #918DCA;padding:4px 0 4px 16px;">
                          <p style="margin:0;font-size:14px;color:#666;line-height:1.7;">설정하신 응답자 목표에 도달했습니다. 첨부된 PDF에서 전체 응답 통계와 인사이트를 확인하세요.</p>
                        </td>
                      </tr>
                    </table>

                    <p style="margin:32px 0 0;font-size:12px;color:#bbb;text-align:center;">© 2025 FormFlex · 본 메일은 발신 전용입니다.</p>
                  </td>
                </tr>

              </table>
            </td>
          </tr>
        </table>
      </div>
    `,
    attachments: [
      {
        filename: `report_${surveyId}.pdf`,
        content: pdfBuffer,
      },
    ],
  });
  timer.lap('sendMail');
  logTiming();
};

module.exports = { sendPdfReportEmail };
