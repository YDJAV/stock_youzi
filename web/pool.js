/* ============================================================
   游资动向 · 严格模式股票池
   三层：观察 / 备战 / 持仓；手动搜索入池
   六项检查：位置 / 趋势 / 人气 / 量能 / 指标(手输) / 业绩
   一票否决：趋势=下跌 或 立案调查/退市风险等大雷（业绩亏损只提示）
   进备战：六项全确认 + 买点/止损/目标三价必填 + 无否决
   结论 3 个交易日过期置灰；持仓破止损红警 + 继续持有理由
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    if (!T) return;

    var LS_POOL = 'yz_pool_v1';
    var LS_CAL = 'yz_tradecal';
    var API_KLINE = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
    var API_ULIST = 'https://push2.eastmoney.com/api/qt/ulist.np/get';
    var API_FIN = 'https://datacenter-web.eastmoney.com/api/data/v1/get';
    var API_SUGGEST = 'https://searchapi.eastmoney.com/api/suggest/get';
    var SUGGEST_TOKEN = 'D43BF722C8E33BDC906FB84D85E326E8';

    var CHECK_DEFS = [
        ['position', '位置'], ['trend', '趋势'], ['pop', '人气'],
        ['volume', '量能'], ['indicator', '指标'], ['finance', '业绩']
    ];

    var db = T.readJSON(LS_POOL, null) || { stocks: {} };
    var ui = { tier: 'watch', view: 'list', detailCode: '', loading: false, searchResults: [], query: '' };

    function save() { T.writeJSON(LS_POOL, db); }
    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }
    function secid(code) { return T.marketOf(code) + '.' + code; }

    /* ---------- 交易日历（过期判定） ---------- */
    function tradeCal() {
        var today = T.todayKey();
        var c = T.readJSON(LS_CAL, null);
        if (c && c.date === today && c.dates) return Promise.resolve(c.dates);
        var url = API_KLINE + '?secid=1.000001&klt=101&fqt=0&lmt=40&end=20500101&fields1=f1&fields2=f51&_=' + Date.now();
        return T.fetchJSON(url, 9000).then(function (j) {
            var ks = (j && j.data && j.data.klines) || [];
            var dates = ks.map(function (l) { return l.split(',')[0]; });
            T.writeJSON(LS_CAL, { date: today, dates: dates });
            return dates;
        }).catch(function () { return (c && c.dates) || []; });
    }
    function tradeDaysSince(dateStr, cal) {
        if (!dateStr) return 99;
        var today = T.todayKey();
        if (cal && cal.length) {
            var n = 0;
            cal.forEach(function (d) { if (d > dateStr && d <= today) n++; });
            return n;
        }
        /* 兜底：按工作日估算 */
        var a = new Date(dateStr), b = new Date(today), n2 = 0;
        for (var d = new Date(a); d < b; d.setDate(d.getDate() + 1)) {
            var wd = d.getDay(); if (wd !== 0 && wd !== 6) n2++;
        }
        return n2;
    }

    /* ---------- 自动数据计算 ---------- */
    function sma(arr, n, i) { if (i < n - 1) return null; var s = 0; for (var k = i - n + 1; k <= i; k++) s += arr[k]; return s / n; }
    function emaSeries(vals, n) {
        var k = 2 / (n + 1), out = [], prev = vals[0];
        for (var i = 0; i < vals.length; i++) { prev = i === 0 ? vals[0] : vals[i] * k + prev * (1 - k); out.push(prev); }
        return out;
    }

    function computeAuto(bars, quote, hotRank, hotTotal, fin) {
        var closes = bars.map(function (b) { return b.c; });
        var n = closes.length, i = n - 1, close = closes[i];
        var ma20 = sma(closes, 20, i), ma60 = sma(closes, 60, i);
        var ma5 = sma(closes, 5, i), ma10 = sma(closes, 10, i);
        /* 位置 */
        var win = bars.slice(-60);
        var hi = Math.max.apply(null, win.map(function (b) { return b.h; }));
        var lo = Math.min.apply(null, win.map(function (b) { return b.l; }));
        var posPct = hi > lo ? (close - lo) / (hi - lo) * 100 : 50;
        var d20 = ma20 ? (close / ma20 - 1) * 100 : 0;
        var d60 = ma60 ? (close / ma60 - 1) * 100 : 0;
        var gain20 = n > 20 ? (close / closes[n - 21] - 1) * 100 : 0;
        var position = '60日区间 ' + posPct.toFixed(0) + '%位 · 距MA20 ' + T.fmtPct(d20) + ' · 距MA60 ' + T.fmtPct(d60) + ' · 20日涨幅 ' + T.fmtPct(gain20);
        /* 趋势 */
        var slope20 = ma20 && n > 25 ? (ma20 / sma(closes, 20, i - 5) - 1) * 100 : 0;
        var trendCls, trendTxt;
        if (ma5 && ma10 && ma20 && ma5 > ma10 && ma10 > ma20 && close > ma20) { trendCls = 'up'; trendTxt = '多头排列'; }
        else if (close < ma20 && ma20 && ma60 && ma20 < ma60 && slope20 < 0) { trendCls = 'down'; trendTxt = '空头排列'; }
        else { trendCls = 'mid'; trendTxt = '盘整'; }
        var trend = trendTxt + ' · 价' + (close >= ma20 ? '上' : '下') + 'MA20 · MA20斜率 ' + T.fmtPct(slope20) + ' · 20日 ' + T.fmtPct(gain20);
        /* 人气 */
        var turn = quote && quote.turn != null && quote.turn !== '-' ? Number(quote.turn) : null;
        var pop = hotRank ? ('人气榜第 ' + hotRank.rk + ' 名(共' + hotTotal + ')') : ('榜外(' + hotTotal + '名外)');
        if (turn != null) pop += ' · 换手 ' + turn.toFixed(2) + '%';
        /* 量能 */
        var vol = bars[i].v;
        var prior5 = bars.slice(-6, -1);
        var avg5 = prior5.length ? prior5.reduce(function (a, b) { return a + b.v; }, 0) / prior5.length : vol;
        var vr = avg5 ? vol / avg5 : 1;
        var volume = '量比 ' + vr.toFixed(2) + ' · 今日 ' + T.fmtMoney(vol) + '手 · 5日均 ' + T.fmtMoney(avg5) + '手' + (vr >= 1.5 ? ' · 放量' : (vr <= 0.7 ? ' · 缩量' : ' · 平量'));
        /* 指标 MACD 参考 */
        var e12 = emaSeries(closes, 12), e26 = emaSeries(closes, 26);
        var dif = e12.map(function (v, k) { return v - e26[k]; });
        var dea = emaSeries(dif, 9);
        var hist = 2 * (dif[i] - dea[i]);
        var cross = dif[i] > dea[i] ? (dif[i - 1] <= dea[i - 1] ? '金叉' : '多头') : (dif[i - 1] >= dea[i - 1] ? '死叉' : '空头');
        var macdRef = 'MACD参考：DIF ' + dif[i].toFixed(3) + ' · DEA ' + dea[i].toFixed(3) + ' · 柱 ' + hist.toFixed(3) + '（' + cross + '）';
        /* 业绩 */
        var finance, finCls;
        if (fin) {
            var np = Number(fin.PARENT_NETPROFIT) || 0;
            var npYoy = fin.SJLTZ != null ? Number(fin.SJLTZ) : null;
            var rev = Number(fin.TOTAL_OPERATE_INCOME) || 0;
            var revYoy = fin.YSTZ != null ? Number(fin.YSTZ) : null;
            var rd = String(fin.REPORTDATE || '').slice(0, 10);
            var warn = np < 0 || (npYoy != null && npYoy <= -50);
            finCls = warn ? 'mid' : 'ok';
            finance = rd + '报 · 净利 ' + T.fmtMoney(np) + (npYoy != null ? '(同比' + T.fmtPct(npYoy) + ')' : '') +
                ' · 营收 ' + T.fmtMoney(rev) + (revYoy != null ? '(同比' + T.fmtPct(revYoy) + ')' : '') +
                ' · EPS ' + (fin.BASIC_EPS != null ? fin.BASIC_EPS : '—') +
                (warn ? ' · ⚠亏损或大幅下滑（仅提示，不否决）' : ' · 正常');
        } else { finance = '业绩数据暂缺（接口未返回）'; finCls = 'mid'; }
        return {
            position: { auto: position }, trend: { auto: trend, cls: trendCls },
            pop: { auto: pop }, volume: { auto: volume },
            indicator: { ref: macdRef }, finance: { auto: finance, cls: finCls }
        };
    }

    /* K线：同花顺官方日线优先（东财 push2his 常不可达），失败回退东财 JSONP */
    function emKline(code) {
        var url = API_KLINE + '?secid=' + secid(code) + '&klt=101&fqt=1&lmt=300&end=20500101' +
            '&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&_=' + Date.now();
        return T.jsonp(url, 12000).then(function (j) {
            var d = j && j.data;
            if (!d || !d.klines || !d.klines.length) throw new Error('K线为空');
            return { name: d.name, bars: d.klines.map(function (l) { var a = l.split(','); return { date: a[0], o: +a[1], c: +a[2], h: +a[3], l: +a[4], v: +a[5] }; }) };
        });
    }
    function fetchKline(code) {
        var THS = window.__YZ_THS__;
        if (THS && THS.has()) {
            var end = Date.now(), start = end - 800 * 86400000;
            return THS.get('/api/a-share/prices/historical?thscode=' + THS.toThs(code) +
                '&interval=1d&adjust=forward&start=' + start + '&end=' + end, 15000)
                .then(function (d) {
                    var bars = (d.item || []).map(function (x) {
                        return { date: THS.msToDate(x.date_ms), o: Number(x.open_price), c: Number(x.close_price),
                                 h: Number(x.high_price), l: Number(x.low_price), v: Number(x.volume) };
                    });
                    if (!bars.length) throw new Error('官方K线为空');
                    return { name: '', bars: bars };
                }).catch(function () { return emKline(code); });
        }
        return emKline(code);
    }
    function parseQuote(j) {
        var d = j && j.data && j.data.diff;
        var arr = d ? (Array.isArray(d) ? d : Object.keys(d).map(function (k) { return d[k]; })) : [];
        var x = arr[0] || {};
        return { name: x.f14, price: x.f2, pct: x.f3, turn: x.f8 };
    }
    /* 现价：东财 push2 不给 CORS 头，必须 JSONP；失败再用同花顺快照 */
    function fetchQuote(code) {
        return T.jsonp(API_ULIST + '?secids=' + secid(code) + '&fields=f12,f14,f2,f3,f8&fltt=2&invt=2', 9000)
            .then(parseQuote)
            .catch(function () {
                var THS = window.__YZ_THS__;
                if (!THS || !THS.has()) return {};
                return THS.snapshots([code]).then(function (m) {
                    var x = m[code];
                    return x ? { name: '', price: x.price, pct: x.pct, turn: 0 } : {};
                }).catch(function () { return {}; });
            });
    }
    function fetchFinance(code) {
        var url = API_FIN + '?reportName=RPT_LICO_FN_CPD&columns=ALL&filter=' +
            encodeURIComponent('(SECURITY_CODE="' + code + '")') +
            '&pageNumber=1&pageSize=1&sortTypes=-1&sortColumns=REPORTDATE&source=WEB&client=WEB';
        return T.fetchJSON(url, 10000, 2).then(function (j) {
            var d = j && j.result && j.result.data;
            return (d && d[0]) || null;
        }).catch(function () { return null; });
    }

    /* ---------- 入池 / 层级 ---------- */
    function addStock(code, name) {
        code = String(code).replace(/\D/g, '');
        if (code.length !== 6) return false;
        if (db.stocks[code]) return false;
        db.stocks[code] = {
            code: code, name: name || code, addedAt: T.todayKey(), tier: 'watch',
            checks: {}, checkDate: '', buy: null, stop: null, target: null, holdReasons: [], price: null, pct: null
        };
        save();
        return true;
    }
    /* 一票否决只看硬伤：趋势下跌 或 立案调查/退市风险等大雷；业绩亏损只提示 */
    function vetoOf(s) {
        var c = s.checks || {};
        return (c.trend && c.trend.cls === 'down') || !!(s.risk && s.risk.level === 'hard');
    }

    /* ---------- 大雷核查：同花顺公告 ---------- */
    var RE_HARD = /立案|终止上市|退市风险警示|重大违法强制退市|欺诈发行|市场禁入/;
    var RE_SOFT = /警示函|监管关注|问询函|关注函|通报批评|公开谴责|责令改正|行政处罚|风险提示/;
    function fetchRisk(code, name) {
        var nm = String(name || '');
        var stHard = /(^|[^A-Za-z])\*?ST/i.test(nm) || /退$/.test(nm);
        var base = { checked: false, level: 'none', hard: [], soft: [], pages: 0, at: T.todayKey() };
        if (stHard) { base.hard.push({ date: '', title: '名称含 ST / 退市标记' }); base.level = 'hard'; }
        var THS = window.__YZ_THS__;
        if (!THS || !THS.has()) {
            base.note = '未配置同花顺 Key，无法核查公告（仅按名称判断）';
            return Promise.resolve(base);
        }
        var ctime = '0', pages = 0, hard = [], soft = [];
        function finish(extra) {
            if (extra) hard.push(extra);
            return {
                checked: true, level: hard.length ? 'hard' : (soft.length ? 'soft' : 'none'),
                hard: hard, soft: soft.slice(0, 6), pages: pages, at: T.todayKey()
            };
        }
        function page() {
            return THS.get('/api/news/notice/list?thscode=' + THS.toThs(code) +
                '&ctime=' + encodeURIComponent(ctime) + '&limit=100&classify=all', 15000)
                .then(function (d) {
                    var items = (d && d.items) || [];
                    items.forEach(function (x) {
                        var t = String(x.title || '');
                        if (RE_HARD.test(t)) hard.push({ date: x.date || '', title: t, url: x.pc_url || '' });
                        else if (RE_SOFT.test(t)) soft.push({ date: x.date || '', title: t, url: x.pc_url || '' });
                    });
                    pages++;
                    if (items.length && d.next_ctime && pages < 3 && !hard.length && !stHard) {
                        ctime = d.next_ctime;
                        return page();
                    }
                    return finish(stHard ? { date: '', title: '名称含 ST / 退市标记' } : null);
                });
        }
        return page().catch(function () {
            base.note = '公告接口取数失败，未能完成大雷核查';
            base.level = base.hard.length ? 'hard' : 'none';
            return base;
        });
    }
    function allConfirmed(s) {
        var c = s.checks || {};
        return CHECK_DEFS.every(function (d) { return c[d[0]] && c[d[0]].confirmed; });
    }
    function canReady(s) {
        return allConfirmed(s) && !vetoOf(s) && s.buy > 0 && s.stop > 0 && s.target > 0;
    }

    /* ---------- 搜索（用原页面 jsonpEM 走 JSONP，绕过 suggest 接口无 CORS 头） ---------- */
    function search(kw, cb) {
        if (!kw) { cb([]); return; }
        var url = API_SUGGEST + '?input=' + encodeURIComponent(kw) + '&type=14&token=' + SUGGEST_TOKEN + '&count=10';
        function parse(data) {
            var arr = (data && data.QuotationCodeTable && data.QuotationCodeTable.Data) || [];
            var res = [];
            arr.forEach(function (x) {
                var code = String(x.Code || '').trim();
                var name = String(x.Name || '').trim();
                if (!/^\d{6}$/.test(code) || !name) return;
                var cls = String(x.Classify || '');
                if (cls && cls !== 'AStock' && cls !== 'BJStock') return;
                if (!/^[036489]\d{5}$/.test(code)) return;
                res.push({ code: code, name: name, type: x.SecurityTypeName || 'A股' });
            });
            return res.slice(0, 8);
        }
        if (typeof window.jsonpEM === 'function') {
            window.jsonpEM(url, function (data, err) { cb(err ? [] : parse(data)); }, 7000);
        } else {
            T.fetchJSON(url, 7000).then(function (j) { cb(parse(j)); }).catch(function () { cb([]); });
        }
    }

    /* ---------- 渲染：列表 ---------- */
    function tierCounts() {
        var c = { watch: 0, ready: 0, hold: 0 };
        Object.keys(db.stocks).forEach(function (k) { c[db.stocks[k].tier] = (c[db.stocks[k].tier] || 0) + 1; });
        return c;
    }

    function render(root) {
        root.innerHTML = '';
        var scroll = el('div', 'pool-scroll');
        root.appendChild(scroll);
        if (ui.view === 'detail' && db.stocks[ui.detailCode]) { renderDetail(scroll, db.stocks[ui.detailCode]); return; }

        var head = el('div', 'pool-head');
        head.innerHTML = '<div class="pool-title">股票池 <span class="pool-mode">严格模式</span></div>' +
            '<div class="pool-sub">手动加票 · 六项检查全过 + 三价齐全才能进备战</div>';
        scroll.appendChild(head);

        /* 搜索加票 */
        var sbox = el('div', 'pool-search');
        var inp = el('input', 'pool-search-inp');
        inp.type = 'text'; inp.placeholder = '输入代码 / 名称 / 拼音，搜索后点「加入」'; inp.value = ui.query;
        sbox.appendChild(inp);
        var sres = el('div', 'pool-sres');
        sbox.appendChild(sres);
        scroll.appendChild(sbox);
        var stimer = null;
        inp.oninput = function () {
            ui.query = inp.value;
            clearTimeout(stimer);
            stimer = setTimeout(function () {
                search(inp.value.trim(), function (res) {
                    ui.searchResults = res;
                    sres.innerHTML = '';
                    res.forEach(function (r) {
                        var item = el('div', 'pool-sitem');
                        var inPool = !!db.stocks[r.code];
                        item.innerHTML = '<span><b>' + r.name + '</b> <i>' + r.code + ' · ' + r.type + '</i></span>';
                        var btn = el('span', 'pool-sadd' + (inPool ? ' done' : ''), inPool ? '在池' : '加入');
                        btn.onclick = function () {
                            if (addStock(r.code, r.name)) { btn.textContent = '已加'; btn.classList.add('done'); render(root); inp.value = ''; ui.query = ''; sres.innerHTML = ''; }
                        };
                        item.appendChild(btn);
                        sres.appendChild(item);
                    });
                    if (!res.length && inp.value.trim()) sres.innerHTML = '<div class="pool-snone">无匹配A股</div>';
                });
            }, 300);
        };

        /* 层级页签 */
        var counts = tierCounts();
        var tabs = el('div', 'pool-tabs');
        [['watch', '观察'], ['ready', '备战'], ['hold', '持仓']].forEach(function (t) {
            var b = el('div', 'pool-tab' + (ui.tier === t[0] ? ' on' : ''), t[1] + ' <span>' + (counts[t[0]] || 0) + '</span>');
            b.onclick = function () { ui.tier = t[0]; render(root); };
            tabs.appendChild(b);
        });
        scroll.appendChild(tabs);

        var list = el('div', 'pool-list');
        scroll.appendChild(list);
        var codes = Object.keys(db.stocks).filter(function (k) { return db.stocks[k].tier === ui.tier; });
        codes.sort(function (a, b) { return (db.stocks[b].addedAt || '').localeCompare(db.stocks[a].addedAt || ''); });
        if (!codes.length) {
            list.innerHTML = '<div class="pool-empty">该层暂无股票<br>观察层：搜索上方加入<br>备战层：六项检查全过 + 填三价后进入<br>持仓层：从备战层移入</div>';
            return;
        }
        /* 先用缓存日历（无则按工作日估算）立即渲染卡片，不阻塞在网络请求上 */
        function paintCards(cal) {
            list.innerHTML = '';
            codes.forEach(function (code) { list.appendChild(stockCard(db.stocks[code], cal, root)); });
        }
        paintCards((T.readJSON(LS_CAL, null) || {}).dates || []);
        tradeCal().then(function (cal) { if (ui.view === 'list') paintCards(cal); });
    }

    function stockCard(s, cal, root) {
        var expired = s.checkDate ? tradeDaysSince(s.checkDate, cal) >= 3 : false;
        var veto = vetoOf(s);
        var card = el('div', 'pool-card' + (expired && s.tier !== 'watch' ? ' expired' : '') + (veto ? ' veto' : ''));
        var pctCls = Number(s.pct) > 0 ? 'up' : (Number(s.pct) < 0 ? 'down' : '');
        var badges = CHECK_DEFS.map(function (d) {
            var c = (s.checks || {})[d[0]];
            var ok = c && c.confirmed;
            var bad = (d[0] === 'trend' && c && c.cls === 'down') || (d[0] === 'finance' && c && c.cls === 'bad');
            return '<span class="pool-badge ' + (bad ? 'bad' : (ok ? 'ok' : 'no')) + '" title="' + d[1] + '">' + d[1].charAt(0) + '</span>';
        }).join('');
        var priceLine = (s.tier !== 'watch') ?
            '<div class="pool-prices">买 ' + (s.buy || '—') + ' · 损 ' + (s.stop || '—') + ' · 目标 ' + (s.target || '—') + '</div>' : '';
        var stopAlert = (s.tier === 'hold' && s.stop > 0 && s.price != null && s.price !== '-' && Number(s.price) < s.stop);
        card.innerHTML =
            '<div class="pool-card-h"><b>' + s.name + '</b><i>' + s.code + '</i>' +
            '<span class="pool-cur ' + pctCls + '">' + (s.price != null && s.price !== '-' ? Number(s.price).toFixed(2) : '—') +
            ' ' + (s.pct != null && s.pct !== '-' ? T.fmtPct(Number(s.pct)) : '') + '</span></div>' +
            '<div class="pool-badges">' + badges + (expired && s.tier !== 'watch' ? '<span class="pool-exp">结论过期</span>' : '') + (veto ? '<span class="pool-veto-tag">一票否决</span>' : '') + '</div>' +
            priceLine +
            (stopAlert ? '<div class="pool-stop-alert">⚠ 已破止损价 ' + s.stop + '，须写继续持有理由</div>' : '');
        card.onclick = function () { ui.view = 'detail'; ui.detailCode = s.code; render(root); };
        return card;
    }

    /* ---------- 渲染：六项检查详情 ---------- */
    function renderDetail(scroll, s) {
        var top = el('div', 'pool-detail-top');
        var back = el('span', 'pool-back', '‹ 返回');
        back.onclick = function () { ui.view = 'list'; render(scroll.parentNode); };
        top.appendChild(back);
        var pctCls = Number(s.pct) > 0 ? 'up' : (Number(s.pct) < 0 ? 'down' : '');
        top.appendChild(el('span', 'pool-detail-name', '<b>' + s.name + '</b> ' + s.code +
            ' <span class="' + pctCls + '">' + (s.price != null && s.price !== '-' ? Number(s.price).toFixed(2) + ' ' + T.fmtPct(Number(s.pct)) : '') + '</span>'));
        var kl = el('span', 'pool-detail-k', 'K线');
        kl.onclick = function () { if (window.__showKline) window.__showKline(s.code, s.name); };
        top.appendChild(kl);
        scroll.appendChild(top);

        var veto = vetoOf(s);
        if (veto) {
            var vb = el('div', 'pool-veto-banner');
            var reasons = [];
            if (s.checks.trend && s.checks.trend.cls === 'down') reasons.push('趋势=下跌');
            if (s.risk && s.risk.level === 'hard') {
                var h = (s.risk.hard && s.risk.hard[0]) || null;
                reasons.push('大雷：' + (h ? h.title.replace(/^[^：:]*[：:]/, '') : '立案/退市风险'));
            }
            vb.innerHTML = '⛔ 一票否决：' + reasons.join(' / ') + ' —— 严格模式禁止进入备战池';
            scroll.appendChild(vb);
        }
        /* 公告风险核查结果（业绩亏损只提示，这里才是硬雷） */
        var rk = s.risk;
        if (rk) {
            var rb = el('div', 'pool-risk' + (rk.level === 'hard' ? ' hard' : (rk.level === 'soft' ? ' soft' : '')));
            var lines = [];
            if (rk.level === 'hard') lines.push('<b>⛔ 查到大雷</b>');
            else if (rk.level === 'soft') lines.push('<b>⚠ 有监管类公告（提示）</b>');
            else if (rk.checked) lines.push('<b>✓ 近期公告未见立案/退市等大雷</b>');
            else lines.push('<b>公告未核查</b>' + (rk.note ? '：' + rk.note : '，点上方刷新自动数据'));
            (rk.hard || []).slice(0, 3).forEach(function (x) {
                lines.push('<div class="pool-risk-i hard">' + (x.date || '') + ' ' + x.title + '</div>');
            });
            (rk.soft || []).slice(0, 3).forEach(function (x) {
                lines.push('<div class="pool-risk-i">' + (x.date || '') + ' ' + x.title + '</div>');
            });
            if (rk.checked) lines.push('<div class="pool-risk-n">已扫描最近 ' + (rk.pages || 1) * 20 + ' 条公告 · ' + (rk.at || '') + '</div>');
            rb.innerHTML = lines.join('');
            scroll.appendChild(rb);
        }
        var cal = T.readJSON(LS_CAL, null);
        var expired = s.checkDate && tradeDaysSince(s.checkDate, cal && cal.dates) >= 3;
        if (expired && s.tier !== 'watch') {
            scroll.appendChild(el('div', 'pool-exp-banner', '⏳ 检查结论已过期（≥3个交易日），请刷新数据并重新逐项确认'));
        }

        var refresh = el('div', 'pool-refresh', ui.loading ? '数据刷新中…' : '↻ 刷新自动数据（位置/趋势/人气/量能/业绩/大雷核查）');
        refresh.onclick = function () { if (!ui.loading) refreshAuto(scroll.parentNode, s); };
        scroll.appendChild(refresh);

        var checks = el('div', 'pool-checks');
        scroll.appendChild(checks);
        CHECK_DEFS.forEach(function (d) { checks.appendChild(checkRow(s, d[0], d[1], scroll.parentNode)); });

        /* 三价 */
        var prices = el('div', 'pool-price-box');
        prices.innerHTML = '<div class="pool-price-title">交易三价（进备战必填）</div>';
        [['buy', '买点'], ['stop', '止损'], ['target', '目标']].forEach(function (p) {
            var row = el('div', 'pool-price-row');
            row.appendChild(el('label', '', p[1]));
            var inp = el('input', 'pool-price-inp');
            inp.type = 'number'; inp.step = '0.01'; inp.inputMode = 'decimal'; inp.placeholder = '价格';
            inp.value = s[p[0]] != null ? s[p[0]] : '';
            inp.onchange = function () { s[p[0]] = inp.value === '' ? null : Number(inp.value); save(); updateActions(); };
            row.appendChild(inp);
            prices.appendChild(row);
        });
        scroll.appendChild(prices);

        /* 持仓继续持有理由 */
        if (s.tier === 'hold') {
            var stopAlert = s.stop > 0 && s.price != null && s.price !== '-' && Number(s.price) < s.stop;
            var hr = el('div', 'pool-hold-box');
            hr.innerHTML = '<div class="pool-price-title">' + (stopAlert ? '⚠ 破止损 · 继续持有理由（必填）' : '继续持有理由（复盘存档）') + '</div>';
            var ta = el('textarea', 'pool-hold-ta');
            ta.placeholder = '写下此刻继续持有的理由，存档供复盘对比…';
            hr.appendChild(ta);
            var saveBtn = el('div', 'pool-hold-save', '存档理由');
            saveBtn.onclick = function () {
                var txt = ta.value.trim();
                if (txt.length < 2) { T.toast('请填写理由', 'err'); return; }
                s.holdReasons = s.holdReasons || [];
                s.holdReasons.push({ text: txt, at: T.todayKey(), price: s.price });
                save(); ta.value = ''; renderHoldReasons();
            };
            hr.appendChild(saveBtn);
            var hrList = el('div', 'pool-hold-list');
            hr.appendChild(hrList);
            function renderHoldReasons() {
                hrList.innerHTML = (s.holdReasons || []).slice().reverse().map(function (r) {
                    return '<div class="pool-hold-item"><i>' + r.at + (r.price != null ? ' · 价' + r.price : '') + '</i>' + r.text + '</div>';
                }).join('') || '<div class="pool-snone">暂无存档</div>';
            }
            renderHoldReasons();
            scroll.appendChild(hr);
        }

        /* 操作按钮 */
        var actions = el('div', 'pool-actions');
        scroll.appendChild(actions);
        function updateActions() {
            actions.innerHTML = '';
            if (s.tier === 'watch') {
                var ready = el('div', 'pool-act primary' + (canReady(s) ? '' : ' disabled'), '进入备战池');
                ready.onclick = function () {
                    if (!canReady(s)) {
                        T.toast('需满足：六项全部确认 + 无否决 + 买点/止损/目标三价齐全', 'err');
                        return;
                    }
                    s.tier = 'ready'; s.checkDate = T.todayKey(); save(); ui.tier = 'ready'; ui.view = 'list'; render(scroll.parentNode);
                };
                actions.appendChild(ready);
                if (!canReady(s)) {
                    var miss = [];
                    if (vetoOf(s)) miss.push('存在一票否决');
                    if (!allConfirmed(s)) miss.push('六项未全确认');
                    if (!(s.buy > 0 && s.stop > 0 && s.target > 0)) miss.push('三价未齐');
                    actions.appendChild(el('div', 'pool-act-note', '未达标：' + miss.join('、')));
                }
            } else if (s.tier === 'ready') {
                var hold = el('div', 'pool-act primary', '移入持仓');
                hold.onclick = function () { s.tier = 'hold'; save(); ui.tier = 'hold'; ui.view = 'list'; render(scroll.parentNode); };
                actions.appendChild(hold);
                var backW = el('div', 'pool-act', '退回观察');
                backW.onclick = function () { s.tier = 'watch'; save(); ui.tier = 'watch'; ui.view = 'list'; render(scroll.parentNode); };
                actions.appendChild(backW);
            } else {
                var backR = el('div', 'pool-act', '退回备战');
                backR.onclick = function () { s.tier = 'ready'; save(); ui.tier = 'ready'; ui.view = 'list'; render(scroll.parentNode); };
                actions.appendChild(backR);
            }
            var del = el('div', 'pool-act danger', '删除');
            del.onclick = function () {
                T.confirm('删除 ' + s.name + ' 及其检查记录？', '删除', '取消').then(function (ok) {
                    if (!ok) return;
                    delete db.stocks[s.code]; save(); ui.view = 'list'; render(scroll.parentNode);
                    T.toast('已删除 ' + s.name);
                });
            };
            actions.appendChild(del);
        }
        updateActions();
        s.__updateActions = updateActions;
    }

    function checkRow(s, key, label, root) {
        var c = (s.checks || {})[key] || {};
        var row = el('div', 'pool-check');
        var head = el('div', 'pool-check-h');
        head.appendChild(el('span', 'pool-check-label', label));
        var status = el('span', 'pool-check-status');
        head.appendChild(status);
        row.appendChild(head);

        var body = el('div', 'pool-check-body');
        row.appendChild(body);

        function paint() {
            var cc = (s.checks || {})[key] || {};
            var bad = (key === 'trend' && cc.cls === 'down') || (key === 'finance' && cc.cls === 'bad');
            status.textContent = bad ? '⛔否决' : (cc.confirmed ? '✓已确认' : '待确认');
            status.className = 'pool-check-status ' + (bad ? 'bad' : (cc.confirmed ? 'ok' : 'no'));
            row.classList.toggle('bad', bad);
            row.classList.toggle('confirmed', !!cc.confirmed && !bad);
        }

        if (key === 'indicator') {
            body.appendChild(el('div', 'pool-check-auto ref', c.ref || 'MACD参考：刷新数据后生成'));
            var ta = el('textarea', 'pool-ind-ta');
            ta.placeholder = '手动写下你的指标判断（≥4字才算确认）：如「MACD零轴上金叉，量能配合，日线级别买点成立」';
            ta.value = c.text || '';
            body.appendChild(ta);
            var cnt = el('div', 'pool-ind-cnt');
            body.appendChild(cnt);
            function updCnt() { var n = ta.value.trim().length; cnt.textContent = n + ' 字' + (n < 4 ? '（至少4字）' : ' ✓'); cnt.className = 'pool-ind-cnt' + (n >= 4 ? ' ok' : ''); }
            ta.oninput = function () {
                s.checks = s.checks || {};
                s.checks.indicator = s.checks.indicator || {};
                s.checks.indicator.text = ta.value;
                s.checks.indicator.confirmed = ta.value.trim().length >= 4;
                s.checks.indicator.at = T.todayKey();
                save(); updCnt(); paint(); if (s.__updateActions) s.__updateActions();
            };
            updCnt();
        } else {
            body.appendChild(el('div', 'pool-check-auto', c.auto || '点上方「刷新自动数据」生成'));
            var btn = el('div', 'pool-check-btn' + (c.confirmed ? ' done' : ''), c.confirmed ? '✓ 已确认（点取消）' : '确认此项');
            btn.onclick = function () {
                s.checks = s.checks || {};
                s.checks[key] = s.checks[key] || {};
                if (!s.checks[key].auto) { T.toast('请先刷新自动数据', 'err'); return; }
                s.checks[key].confirmed = !s.checks[key].confirmed;
                s.checks[key].at = T.todayKey();
                save(); paint();
                btn.textContent = s.checks[key].confirmed ? '✓ 已确认（点取消）' : '确认此项';
                btn.classList.toggle('done', s.checks[key].confirmed);
                if (s.__updateActions) s.__updateActions();
            };
            body.appendChild(btn);
        }
        paint();
        return row;
    }

    function refreshAuto(root, s) {
        ui.loading = true; render(root);
        var code = s.code;
        Promise.all([
            fetchKline(code).catch(function (e) { return { err: e }; }),
            fetchQuote(code).catch(function () { return {}; }),
            fetchFinance(code).catch(function () { return null; }),
            fetchRisk(code, s.name).catch(function () { return { checked: false, level: 'none', hard: [], soft: [], note: '公告核查失败' }; }),
            (window.__YZ_HOT__ ? window.__YZ_HOT__.ensureLoaded().catch(function () { return []; }) : Promise.resolve([]))
        ]).then(function (res) {
            var kl = res[0], quote = res[1], fin = res[2];
            s.risk = res[3] || { checked: false, level: 'none', hard: [], soft: [] };
            if (!kl || kl.err || !kl.bars || !kl.bars.length) {
                ui.loading = false;
                var THS = window.__YZ_THS__;
                T.toast((THS && THS.has())
                    ? '刷新失败：同花顺与东财的日线都没取到，检查网络后重试'
                    : '刷新失败：东财日线不可达。到「我的」填同花顺 Key 后可用官方日线', 'err');
                render(root);
                return;
            }
            var hotRank = window.__YZ_HOT__ ? window.__YZ_HOT__.rankOf(code) : null;
            var hotTotal = window.__YZ_HOT__ ? window.__YZ_HOT__.total() : 0;
            var auto = computeAuto(kl.bars, quote, hotRank, hotTotal, fin);
            s.checks = s.checks || {};
            ['position', 'trend', 'pop', 'volume', 'finance'].forEach(function (k) {
                s.checks[k] = s.checks[k] || {};
                s.checks[k].auto = auto[k].auto;
                if (auto[k].cls) s.checks[k].cls = auto[k].cls;
                s.checks[k].confirmed = false;   // 数据更新后需重新确认
            });
            s.checks.indicator = s.checks.indicator || {};
            s.checks.indicator.ref = auto.indicator.ref;
            if (kl.name) s.name = kl.name;
            if (quote.price != null) { s.price = quote.price; s.pct = quote.pct; }
            else T.toast('已刷新，但现价没取到（行情接口无响应）', 'err');
            save();
            ui.loading = false; render(root);
        }).catch(function (e) {
            ui.loading = false;
            T.toast('刷新失败：' + (e && e.message ? e.message : '网络异常'), 'err');
            render(root);
        });
    }

    /* ---------- 对外入口 ---------- */
    window.__renderPool = function (container) {
        if (!container) return;
        render(container);
        /* 刷新持仓/备战现价 */
        var codes = Object.keys(db.stocks).filter(function (k) { return db.stocks[k].tier !== 'watch'; });
        if (codes.length) {
            var secids = codes.map(function (c) { return secid(c); }).join(',');
            T.jsonp(API_ULIST + '?secids=' + secids + '&fields=f12,f2,f3&fltt=2&invt=2', 9000).then(function (j) {
                var d = j && j.data && j.data.diff;
                if (!d) throw new Error('no data');
                var arr = Array.isArray(d) ? d : Object.keys(d).map(function (k) { return d[k]; });
                var changed = false;
                arr.forEach(function (x) {
                    if (x && x.f12 && db.stocks[x.f12]) { db.stocks[x.f12].price = x.f2; db.stocks[x.f12].pct = x.f3; changed = true; }
                });
                if (changed) { save(); if (ui.view === 'list') render(container); }
            }).catch(function () {
                var THS = window.__YZ_THS__;
                if (!THS || !THS.has()) return;
                THS.snapshots(codes).then(function (m) {
                    var changed = false;
                    codes.forEach(function (c) {
                        var x = m[c];
                        if (x && db.stocks[c]) { db.stocks[c].price = x.price; db.stocks[c].pct = x.pct; changed = true; }
                    });
                    if (changed) { save(); if (ui.view === 'list') render(container); }
                }).catch(function () {});
            });
        }
    };

    window.__YZ_POOL__ = {
        add: function (code, name) { var ok = addStock(code, name); return ok; },
        open: function (code) { if (db.stocks[code]) { ui.view = 'detail'; ui.detailCode = code; } },
        data: function () { return db; },
        importData: function (obj) { if (obj && obj.stocks) { db = obj; save(); } },
        refresh: function () { var c = document.getElementById('modPool'); if (c) render(c); }
    };
})();