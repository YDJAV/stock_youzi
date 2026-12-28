/* ============================================================
   游资动向 · 股票池（明日计划）
   三层：候选 / 明日计划 / 持仓
   手动判断：位置(4选) 趋势(3选) 量能(手写) 指标(手写)
   明日计划三价：买点 / 卖点 / 止损（各带一句依据）
   自动参考：位置/趋势/量能/指标/人气/业绩（只做参考，不参与打分）
   硬雷：立案、退市风险等 → 一票否决；业绩亏损只提示
   过期：计划跨过完整交易日未更新 → 置灰提示
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    if (!T) return;

    var LS = 'yz_pool_v2';
    var LS_OLD = 'yz_pool_v1';
    var LS_CAL = 'yz_tradecal';
    var LS_HOT = 'yz_hotrank_v2';

    var API_KLINE = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
    var API_ULIST = 'https://push2.eastmoney.com/api/qt/ulist.np/get';
    var API_FIN = 'https://datacenter-web.eastmoney.com/api/data/v1/get';
    var API_SUGGEST = 'https://searchapi.eastmoney.com/api/suggest/get';
    var SUGGEST_TOKEN = 'D43BF722C8E33BDC906FB84D85E326E8';

    var POS = [['low', '低位'], ['mid', '中位'], ['midh', '中高位'], ['high', '高位']];
    var TREND = [['down', '空头'], ['mid', '震荡'], ['up', '多头']];
    var TIERS = [['watch', '候选'], ['ready', '明日计划'], ['hold', '持仓']];

    function posIdx(p) { for (var i = 0; i < POS.length; i++) if (POS[i][0] === p) return i; return -1; }
    function posLabel(p) { for (var i = 0; i < POS.length; i++) if (POS[i][0] === p) return POS[i][1]; return ''; }
    function trendLabel(t) { for (var i = 0; i < TREND.length; i++) if (TREND[i][0] === t) return TREND[i][1]; return ''; }
    function tierLabel(t) { for (var i = 0; i < TIERS.length; i++) if (TIERS[i][0] === t) return TIERS[i][1]; return ''; }

    /* ---------- 数据装载与旧版迁移 ---------- */
    function norm(s) {
        s.tier = s.tier || 'watch';
        if (s.popManual == null) s.popManual = '';
        if (s.theme == null) s.theme = '';
        s.holdReasons = s.holdReasons || [];
        if (!s.auto) s.auto = {};
        return s;
    }
    function migrate(old) {
        var out = { stocks: {} };
        Object.keys(old.stocks || {}).forEach(function (k) {
            var s = old.stocks[k] || {};
            var c = s.checks || {};
            /* 位置：从旧自动值「60日区间 72%位」推断 */
            var pos = 'mid', m = String((c.position && c.position.auto) || '').match(/(\d+)%位/);
            if (m) { var p = Number(m[1]); pos = p < 25 ? 'low' : (p < 55 ? 'mid' : (p < 80 ? 'midh' : 'high')); }
            var trend = (c.trend && c.trend.cls) || 'mid';
            if (trend !== 'up' && trend !== 'down') trend = 'mid';
            var volTxt = String((c.volume && c.volume.auto) || '');
            out.stocks[k] = norm({
                code: s.code || k, name: s.name || k,
                tier: s.tier === 'hold' ? 'hold' : (s.tier === 'ready' ? 'ready' : 'watch'),
                pos: pos, trend: trend,
                volNote: volTxt ? volTxt.split(' · ').slice(0, 3).join(' · ') : '',
                indNote: (c.indicator && c.indicator.text) || '',
                buy: s.buy || null, sell: s.target || null, stop: s.stop || null,
                buyNote: '', sellNote: '', stopNote: '',
                planAt: s.checkDate || s.addedAt || '',
                addedAt: s.addedAt || T.todayKey(),
                price: s.price != null ? s.price : null, pct: s.pct != null ? s.pct : null,
                auto: {}, risk: s.risk || null, holdReasons: s.holdReasons || []
            });
        });
        return out;
    }
    function load() {
        var d = T.readJSON(LS, null);
        if (d && d.stocks) {
            Object.keys(d.stocks).forEach(function (k) { d.stocks[k] = norm(d.stocks[k]); });
            return d;
        }
        var old = T.readJSON(LS_OLD, null);
        if (old && old.stocks && Object.keys(old.stocks).length) {
            var n = migrate(old);
            T.writeJSON(LS, n);
            return n;
        }
        return { stocks: {} };
    }

    var db;
    try { db = load(); } catch (eLoad) { db = { stocks: {} }; if (window.__YZ_SHOW_ERR__) window.__YZ_SHOW_ERR__('股票池数据读取失败，已用空池启动：' + (eLoad && eLoad.message), 'pool-data'); }
    var ui = {
        view: 'list', tier: '', code: '', filter: 'all', query: '', sres: [],
        loading: false, hot: { map: {}, total: 0, at: '' }
    };
    function save() { T.writeJSON(LS, db); }
    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }
    function secid(code) { return T.marketOf(code) + '.' + code; }
    function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
    function pctTxt(v) { return v != null && v !== '-' && isFinite(Number(v)) ? T.fmtPct(Number(v)) : ''; }

    /* ---------- 交易日历 / 过期 ---------- */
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
    /* 已走完的最近交易日：盘中按上一交易日算，收盘后才把今天算进去 */
    function lastDoneDay(cal) {
        var today = T.todayKey(), h = new Date().getHours();
        if (!cal || !cal.length) {
            var d = new Date(today + 'T00:00:00');
            if (h < 15) d.setDate(d.getDate() - 1);
            while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
            return d.getFullYear() + '-' + T.pad(d.getMonth() + 1) + '-' + T.pad(d.getDate());
        }
        var list = cal.filter(function (x) { return x <= today; });
        if (!list.length) return '';
        var last = list[list.length - 1];
        if (last === today && h < 15) return list.length > 1 ? list[list.length - 2] : '';
        return last;
    }
    function isStale(s, cal) {
        if (!s.planAt) return false;
        var ld = lastDoneDay(cal);
        return !!(ld && s.planAt < ld);
    }

    /* ---------- 自动参考 ---------- */
    function sma(arr, n, i) { if (i < n - 1) return null; var s = 0; for (var k = i - n + 1; k <= i; k++) s += arr[k]; return s / n; }
    function emaSeries(vals, n) {
        var k = 2 / (n + 1), out = [], prev = vals[0];
        for (var i = 0; i < vals.length; i++) { prev = i === 0 ? vals[0] : vals[i] * k + prev * (1 - k); out.push(prev); }
        return out;
    }

    function computeAuto(bars, quote, hot, fin) {
        var closes = bars.map(function (b) { return b.c; });
        var n = closes.length, i = n - 1, close = closes[i];
        var ma5 = sma(closes, 5, i), ma10 = sma(closes, 10, i), ma20 = sma(closes, 20, i), ma60 = sma(closes, 60, i);
        var win = bars.slice(-60);
        var hi = Math.max.apply(null, win.map(function (b) { return b.h; }));
        var lo = Math.min.apply(null, win.map(function (b) { return b.l; }));
        var posPct = hi > lo ? (close - lo) / (hi - lo) * 100 : 50;
        var d20 = ma20 ? (close / ma20 - 1) * 100 : 0;
        var d60 = ma60 ? (close / ma60 - 1) * 100 : 0;
        var gain20 = n > 20 ? (close / closes[n - 21] - 1) * 100 : 0;
        var hi20 = Math.max.apply(null, bars.slice(-20).map(function (b) { return b.h; }));
        var lo20 = Math.min.apply(null, bars.slice(-20).map(function (b) { return b.l; }));
        var slope20 = ma20 && n > 25 ? (ma20 / sma(closes, 20, i - 5) - 1) * 100 : 0;

        var trendCls, trendTxt;
        if (ma5 && ma10 && ma20 && ma5 > ma10 && ma10 > ma20 && close > ma20) { trendCls = 'up'; trendTxt = '多头排列'; }
        else if (close < ma20 && ma20 && ma60 && ma20 < ma60 && slope20 < 0) { trendCls = 'down'; trendTxt = '空头排列'; }
        else { trendCls = 'mid'; trendTxt = '盘整'; }

        var vol = bars[i].v;
        var prior5 = bars.slice(-6, -1);
        var avg5 = prior5.length ? prior5.reduce(function (a, b) { return a + b.v; }, 0) / prior5.length : vol;
        var vr = avg5 ? vol / avg5 : 1;

        var e12 = emaSeries(closes, 12), e26 = emaSeries(closes, 26);
        var dif = e12.map(function (v, k) { return v - e26[k]; });
        var dea = emaSeries(dif, 9);
        var hist = 2 * (dif[i] - dea[i]);
        var cross = dif[i] > dea[i] ? (dif[i - 1] <= dea[i - 1] ? '金叉' : '多头') : (dif[i - 1] >= dea[i - 1] ? '死叉' : '空头');

        var turn = quote && quote.turn != null && quote.turn !== '-' ? Number(quote.turn) : null;
        var rk = hot && hot.map ? hot.map[quote && quote.code ? quote.code : ''] : null;

        var finTxt = '', finCls = 'mid';
        if (fin) {
            var np = Number(fin.PARENT_NETPROFIT) || 0;
            var npYoy = fin.SJLTZ != null ? Number(fin.SJLTZ) : null;
            var rd = String(fin.REPORTDATE || '').slice(0, 10);
            var warn = np < 0 || (npYoy != null && npYoy <= -50);
            finCls = warn ? 'mid' : 'ok';
            finTxt = rd + ' 报 · 净利 ' + T.fmtMoney(np) + (npYoy != null ? '（同比' + T.fmtPct(npYoy) + '）' : '') +
                (warn ? ' · ⚠亏损或大幅下滑（仅提示）' : ' · 正常');
        } else finTxt = '业绩数据暂缺';

        return {
            n: { close: close, ma5: ma5, ma10: ma10, ma20: ma20, ma60: ma60, hi20: hi20, lo20: lo20, posPct: posPct, gain20: gain20, slope20: slope20 },
            position: '60日区间 ' + posPct.toFixed(0) + '%位 · 距MA20 ' + T.fmtPct(d20) + ' · 距MA60 ' + T.fmtPct(d60) + ' · 20日涨幅 ' + T.fmtPct(gain20),
            trendTxt: trendTxt + ' · 价' + (close >= ma20 ? '上' : '下') + 'MA20 · MA20斜率 ' + T.fmtPct(slope20) + ' · 20日 ' + T.fmtPct(gain20),
            trendCls: trendCls,
            volume: '量比 ' + vr.toFixed(2) + ' · 今日 ' + T.fmtMoney(vol) + '手 · 5日均 ' + T.fmtMoney(avg5) + '手' + (vr >= 1.5 ? ' · 放量' : (vr <= 0.7 ? ' · 缩量' : ' · 平量')),
            indicator: 'MACD DIF ' + dif[i].toFixed(3) + ' · DEA ' + dea[i].toFixed(3) + ' · 柱 ' + hist.toFixed(3) + '（' + cross + '）',
            pop: hot && hot.map ? (hot.map[quote && quote.code] ? ('人气 #' + hot.map[quote.code]) : '人气榜外') : '人气未取到',
            popRank: (hot && hot.map && quote && quote.code) ? (hot.map[quote.code] || 0) : 0,
            finance: finTxt, finCls: finCls,
            turn: turn
        };
    }

    /* ---------- 行情 / K线 / 财报 / 公告 ---------- */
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
        return { code: x.f12, name: x.f14, price: num(x.f2), pct: num(x.f3), turn: num(x.f8) };
    }
    function fetchQuote(code) {
        return T.jsonp(API_ULIST + '?secids=' + secid(code) + '&fields=f12,f14,f2,f3,f8&fltt=2&invt=2', 9000)
            .then(parseQuote)
            .catch(function () {
                var THS = window.__YZ_THS__;
                if (!THS || !THS.has()) return { code: code };
                return THS.snapshots([code]).then(function (m) {
                    var x = m[code];
                    return x ? { code: code, price: x.price, pct: x.pct, turn: null } : { code: code };
                }).catch(function () { return { code: code }; });
            });
    }
    function fetchQuotes(codes) {
        if (!codes.length) return Promise.resolve({});
        var out = {};
        var jobs = [];
        for (var i = 0; i < codes.length; i += 40) {
            (function (chunk) {
                var secids = chunk.map(function (c) { return secid(c); }).join(',');
                jobs.push(T.jsonp(API_ULIST + '?secids=' + secids + '&fields=f12,f14,f2,f3,f8&fltt=2&invt=2', 9000)
                    .then(function (j) {
                        var d = j && j.data && j.data.diff;
                        var arr = d ? (Array.isArray(d) ? d : Object.keys(d).map(function (k) { return d[k]; })) : [];
                        arr.forEach(function (x) {
                            if (x && x.f12) out[x.f12] = { price: num(x.f2), pct: num(x.f3), turn: num(x.f8), name: x.f14 ? String(x.f14) : '' };
                        });
                    }).catch(function () {}));
            })(codes.slice(i, i + 40));
        }
        return Promise.all(jobs).then(function () { return out; });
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
    var RE_HARD = /立案|终止上市|退市风险警示|重大违法强制退市|欺诈发行|市场禁入/;
    var RE_SOFT = /警示函|监管关注|问询函|关注函|通报批评|公开谴责|责令改正|行政处罚|风险提示/;
    function fetchRisk(code, name) {
        var nm = String(name || '');
        var stHard = /(^|[^A-Za-z])\*?ST/i.test(nm) || /退$/.test(nm);
        var base = { checked: false, level: 'none', hard: [], soft: [], pages: 0, at: T.todayKey() };
        if (stHard) { base.hard.push({ date: '', title: '名称含 ST / 退市标记' }); base.level = 'hard'; }
        var THS = window.__YZ_THS__;
        if (!THS || !THS.has()) {
            base.note = '未配置同花顺 Key，仅按名称判断';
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
                        if (RE_HARD.test(t)) hard.push({ date: x.date || '', title: t });
                        else if (RE_SOFT.test(t)) soft.push({ date: x.date || '', title: t });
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
            base.note = '公告接口取数失败，未能完成雷区核查';
            base.level = base.hard.length ? 'hard' : 'none';
            return base;
        });
    }

    /* ---------- 人气榜（同花顺官方热榜，按日缓存） ---------- */
    function hotRanks(force) {
        var ck = LS_HOT + T.todayKey();
        if (!force) {
            var c = T.readJSON(ck, null);
            if (c && c.map && Object.keys(c.map).length) return Promise.resolve(c);
        }
        var THS = window.__YZ_THS__;
        if (!THS || !THS.has()) return Promise.resolve({ map: {}, total: 0 });
        return THS.get('/api/a-share/special-data/hot-stock-list?period=day&limit=100', 15000)
            .then(function (d) {
                var map = {}, total = 0;
                (d.item || []).forEach(function (x) {
                    var code = String(x.ticker || '');
                    if (code) { map[code] = x.rank || (total + 1); total++; }
                });
                var out = { map: map, total: total, at: T.todayKey() };
                T.writeJSON(ck, out);
                return out;
            }).catch(function () { return { map: {}, total: 0 }; });
    }

    /* ---------- 搜索：同花顺标的检索优先（名称/代码都行），东财 suggest 兜底 ---------- */
    function emSearch(kw) {
        return new Promise(function (resolve) {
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
                resolve(res.slice(0, 10));
            }
            if (typeof window.jsonpEM === 'function') window.jsonpEM(url, function (d, err) { resolve(err ? [] : parse(d)); }, 7000);
            else T.fetchJSON(url, 7000).then(function (j) { resolve(parse(j)); }).catch(function () { resolve([]); });
        });
    }
    function thsSearch(kw) {
        var THS = window.__YZ_THS__;
        if (!THS || !THS.has()) return Promise.resolve([]);
        return THS.get('/api/meta/tickers/search?q=' + encodeURIComponent(kw) + '&asset_type=a-share&limit=10', 12000)
            .then(function (d) {
                var out = [];
                (d.item || []).forEach(function (x) {
                    var code = String(x.ticker || '');
                    if (!/^[036489]\d{5}$/.test(code)) return;    /* 只要沪深A股，去北交所 */
                    out.push({ code: code, name: x.name || '', type: 'A股' });
                });
                return out;
            }).catch(function () { return []; });
    }
    function search(kw, cb) {
        kw = String(kw || '').trim();
        if (!kw) { cb([]); return; }
        thsSearch(kw).then(function (a) {
            if (a.length) { cb(a); return; }
            emSearch(kw).then(function (b) {
                if (b.length) { cb(b); return; }
                /* 两路都空：同花顺偶发限流/超时，600ms 后再试一次 */
                setTimeout(function () {
                    thsSearch(kw).then(function (a2) { cb(a2); });
                }, 600);
            });
        });
    }

    /* ---------- 模型判断 ---------- */
    function planComplete(s) { return s.buy > 0 && s.sell > 0 && s.stop > 0; }
    function vetoOf(s) { return s.trend === 'down' || !!(s.risk && s.risk.level === 'hard'); }
    function autoTier(s) {
        if (s.tier === 'hold') return 'hold';
        return (planComplete(s) && !vetoOf(s)) ? 'ready' : 'watch';
    }
    function stock(code, name) {
        code = String(code).replace(/\D/g, '');
        if (code.length !== 6) return null;
        if (!db.stocks[code]) {
            db.stocks[code] = norm({
                code: code, name: name || '', tier: 'watch', pos: '', trend: '',
                volNote: '', indNote: '', buy: null, sell: null, stop: null,
                buyNote: '', sellNote: '', stopNote: '',
                planAt: '', addedAt: T.todayKey(), price: null, pct: null,
                auto: {}, risk: null, holdReasons: []
            });
        }
        return db.stocks[code];
    }

    /* 名称补全：先同花顺检索，失败再由行情 f14 兜底 */
    function resolveName(s, root) {
        if (!s || (s.name && s.name !== s.code)) return;
        thsSearch(s.code).then(function (list) {
            var hit = list.filter(function (x) { return x.code === s.code; })[0];
            if (hit && hit.name) {
                s.name = hit.name; save();
                if (root && ui.view === 'list') render(root);
            }
        });
    }

    /* 进池时补一次缺失名称（每只每会话一次） */
    function fillNames(root) {
        if (ui.nameTried) return;
        ui.nameTried = true;
        var pend = Object.keys(db.stocks).filter(function (k) {
            var s = db.stocks[k];
            return s && (!s.name || s.name === s.code);
        }).slice(0, 8);
        pend.forEach(function (k, i) {
            setTimeout(function () { resolveName(db.stocks[k], root); }, 260 * i);
        });
    }

    /* ---------- 渲染入口 ---------- */
    function render(root) {
        if (!root) return;
        root.innerHTML = '';
        var scroll = el('div', 'pp-scroll');
        root.appendChild(scroll);
        if (ui.view === 'edit') { renderEdit(scroll); return; }
        if (ui.view === 'detail' && db.stocks[ui.code]) { renderDetail(scroll, db.stocks[ui.code]); return; }
        renderList(scroll);
    }

    function counts() {
        var c = { all: 0, up: 0, mid: 0, down: 0, miss: 0, tier: { watch: 0, ready: 0, hold: 0 }, stale: 0 };
        var cal = (T.readJSON(LS_CAL, null) || {}).dates || [];
        Object.keys(db.stocks).forEach(function (k) {
            var s = db.stocks[k];
            c.all++;
            c.tier[s.tier] = (c.tier[s.tier] || 0) + 1;
            if (s.trend === 'up') c.up++; else if (s.trend === 'down') c.down++; else c.mid++;
            if (!planComplete(s)) c.miss++;
            if (isStale(s, cal)) c.stale++;
        });
        return c;
    }

    function tagPos(p) { return '<span class="pp-tag pos-' + p + '">' + posLabel(p) + '</span>'; }
    function tagTrend(t) { return '<span class="pp-tag tr-' + t + '">' + trendLabel(t) + '</span>'; }
    function tagPop(s) {
        var r = s.auto && s.auto.popRank;
        if (r) return '<span class="pp-tag pop">人气 #' + r + '</span>';
        if (s.popManual) return '<span class="pp-tag pop manual">人气 #' + s.popManual + '</span>';
        if (ui.hotTotal) return '<span class="pp-tag pop off">人气 ' + (ui.hotTotal + '+') + '</span>';
        return '<span class="pp-tag pop off">人气待取</span>';
    }
    function tagTheme(s) {
        var t = String(s.theme || '').trim();
        if (!t) return '';
        return '<span class="pp-tag thm">' + (t.length > 10 ? t.slice(0, 10) : t) + '</span>';
    }

    function renderList(scroll) {
        var c = counts();
        if (!ui.tier) ui.tier = (c.tier.ready ? 'ready' : (c.tier.hold ? 'hold' : 'watch'));

        var head = el('div', 'pp-head');
        head.innerHTML = '<div class="pp-hl"><div class="pp-title">明日计划</div>' +
            '<div class="pp-sub">' + c.all + ' 只 · 手动判断四项 + 三价 · 自动数据只做参考</div></div>';
        var addBtn = el('div', 'pp-addbtn', '＋ 加票');
        addBtn.onclick = function () { ui.view = 'edit'; ui.code = ''; ui.query = ''; ui.sres = []; render(scroll.parentNode); };
        head.appendChild(addBtn);
        scroll.appendChild(head);

        var sum = el('div', 'pp-sum');
        [['', c.all, '在册'], ['g', c.up, '多头'], ['m', c.mid, '震荡'], ['e', c.down, '空头'], ['e', c.miss, '缺三价']].forEach(function (x) {
            sum.appendChild(el('div', 'pp-sum-c' + (x[0] ? ' ' + x[0] : ''), '<b>' + x[1] + '</b><span>' + x[2] + '</span>'));
        });
        scroll.appendChild(sum);

        var tiers = el('div', 'pp-tiers');
        TIERS.forEach(function (t) {
            var b = el('div', 'pp-tier' + (ui.tier === t[0] ? ' on' : ''), t[1] + '<em>' + (c.tier[t[0]] || 0) + '</em>');
            b.onclick = function () { ui.tier = t[0]; render(scroll.parentNode); };
            tiers.appendChild(b);
        });
        scroll.appendChild(tiers);

        var filters = el('div', 'pp-filters');
        [['all', '全部', c.all], ['up', '多头', c.up], ['mid', '震荡', c.mid], ['down', '空头', c.down], ['miss', '缺三价', c.miss], ['stale', '待更新', c.stale]]
            .forEach(function (f) {
                var b = el('div', 'pp-fchip' + (ui.filter === f[0] ? ' on' : ''), f[1] + '<i>' + f[2] + '</i>');
                b.onclick = function () { ui.filter = f[0]; render(scroll.parentNode); };
                filters.appendChild(b);
            });
        scroll.appendChild(filters);

        var list = el('div', 'pp-list');
        scroll.appendChild(list);
        var calCache = T.readJSON(LS_CAL, null) || {};
        var cal = calCache.dates || [];
        /* 只有「今天还没有日历缓存且本次进入还没取过」才去拉，且回调绝不整页重绘（否则会死循环） */
        if (!(calCache.date === T.todayKey() && cal.length) && !ui.calTried) {
            ui.calTried = true;
            tradeCal().then(function (cals) {
                ui.calLen = (cals || []).length;
                if (ui.view === 'list' && scroll.parentNode) {
                    /* 用缓存的日历重绘卡片上的过期提示，不重复请求 */
                    var cards = list.children;
                    for (var i = 0; i < cards.length; i++) {
                        var code = cards[i].getAttribute('data-code');
                        var s = code && db.stocks[code];
                        if (s && isStale(s, cals)) cards[i].classList.add('stale');
                    }
                }
            });
        }
        var codes = Object.keys(db.stocks).filter(function (k) {
            var s = db.stocks[k];
            if (s.tier !== ui.tier) return false;
            if (ui.filter === 'up') return s.trend === 'up';
            if (ui.filter === 'mid') return s.trend !== 'up' && s.trend !== 'down';
            if (ui.filter === 'down') return s.trend === 'down';
            if (ui.filter === 'miss') return !planComplete(s);
            if (ui.filter === 'stale') return isStale(s, cal);
            return true;
        });
        codes.sort(function (a, b) {
            var A = db.stocks[a], B = db.stocks[b];
            return String(B.planAt || B.addedAt || '').localeCompare(String(A.planAt || A.addedAt || ''));
        });

        if (!codes.length) {
            list.innerHTML = '<div class="pp-empty">这一层还没有股票<br>' +
                '候选：搜代码/名称加入，先把位置和趋势选上<br>' +
                '明日计划：三价填全且无硬雷自动进这层<br>' +
                '持仓：从明日计划手动移入</div>';
            return;
        }
        codes.forEach(function (code) { list.appendChild(card(db.stocks[code], cal, scroll.parentNode)); });

        refreshQuotes(scroll.parentNode);
    }

    function card(s, cal, root) {
        var stale = isStale(s, cal);
        var veto = vetoOf(s);
        var d = el('div', 'pp-card' + (s.pos ? ' pos-' + s.pos : '') + (stale ? ' stale' : '') + (veto ? ' risk' : ''));
        var pctCls = Number(s.pct) > 0 ? 'up' : (Number(s.pct) < 0 ? 'down' : '');
        var note = [s.volNote, s.indNote].filter(Boolean).join(' · ') || '还没写量能/指标判断';
        function pi(cls, label, v, noteTxt, missWord) {
            if (!(v > 0)) return '<div class="pp-pi miss"><em>' + label + '</em><b>—</b><i>' + (missWord || '未填') + '</i></div>';
            return '<div class="pp-pi ' + cls + '"><em>' + label + '</em><b>' + Number(v).toFixed(2) + '</b><i>' + (noteTxt || '') + '</i></div>';
        }
        d.setAttribute('data-code', s.code);
        d.innerHTML =
            '<div class="pp-r1"><span class="pp-name">' + (s.name || '待补名称') + '</span><span class="pp-code">' + s.code + '</span>' +
            '<span class="pp-px ' + pctCls + '"><b>' + (s.price != null ? Number(s.price).toFixed(2) : '—') + '</b><i>' + pctTxt(s.pct) + '</i></span></div>' +
            '<div class="pp-r2">' +
                (s.pos ? tagPos(s.pos) : '<span class="pp-tag none">位置未选</span>') +
                (s.trend ? tagTrend(s.trend) : '<span class="pp-tag none">趋势未选</span>') +
                tagPop(s) + tagTheme(s) +
            '</div>' +
            '<div class="pp-note">' + note + '</div>' +
            '<div class="pp-plan">' +
                pi('buy', '买点', s.buy, s.buyNote, '待定') +
                pi('sell', '卖点', s.sell, s.sellNote, '待定') +
                pi('stop', '止损', s.stop, s.stopNote, '待定') +
            '</div>' +
            (veto ? '<div class="pp-riskline">⛔ ' + (s.trend === 'down' ? '趋势空头' : '') +
                (s.risk && s.risk.level === 'hard' ? ((s.trend === 'down' ? ' · ' : '') + ((s.risk.hard[0] && s.risk.hard[0].title) || '立案/退市风险')) : '') +
                ' · 不进明日计划</div>' : '') +
            (stale ? '<div class="pp-staleline">⏳ 计划待更新（上次填写 ' + s.planAt + '）</div>' : '');
        d.onclick = function () { ui.view = 'detail'; ui.code = s.code; render(root); };
        return d;
    }

    /* ---------- 详情 ---------- */
    function renderDetail(scroll, s) {
        var cal = (T.readJSON(LS_CAL, null) || {}).dates || [];
        var top = el('div', 'pp-top');
        var back = el('span', 'pp-back', '‹ 返回');
        back.onclick = function () { ui.view = 'list'; render(scroll.parentNode); };
        top.appendChild(back);
        top.appendChild(el('span', 'pp-top-name', '<b>' + (s.name || '待补名称') + '</b> ' + s.code));
        var kl = el('span', 'pp-top-k', 'K线');
        kl.onclick = function () { if (window.__showKline) window.__showKline(s.code, s.name); };
        top.appendChild(kl);
        scroll.appendChild(top);

        var hero = el('div', 'pp-hero');
        hero.innerHTML = '<div class="pp-hero-l"><div class="pp-hero-px ' + (Number(s.pct) > 0 ? 'up' : (Number(s.pct) < 0 ? 'down' : '')) + '">' +
            (s.price != null ? Number(s.price).toFixed(2) : '—') + ' <i>' + pctTxt(s.pct) + '</i></div>' +
            '<div class="pp-hero-tags">' + (s.pos ? tagPos(s.pos) : '<span class="pp-tag none">位置未选</span>') +
            (s.trend ? tagTrend(s.trend) : '<span class="pp-tag none">趋势未选</span>') + tagPop(s) + tagTheme(s) + '</div></div>' +
            '<div class="pp-hero-r">' + tierLabel(s.tier) + (s.planAt ? '<i>计划 ' + s.planAt + '</i>' : '') + '</div>';
        scroll.appendChild(hero);

        if (vetoOf(s)) {
            scroll.appendChild(el('div', 'pp-veto', '⛔ 一票否决：' +
                (s.trend === 'down' ? '趋势空头' : '') +
                (s.risk && s.risk.level === 'hard' ? ((s.trend === 'down' ? ' / ' : '') + '查到大雷') : '') +
                ' —— 不进明日计划'));
        }
        if (isStale(s, cal)) {
            scroll.appendChild(el('div', 'pp-stale-banner', '⏳ 这份计划已跨过完整交易日，建议按最新盘面重填三价'));
        }

        /* 三价 */
        var pl = el('div', 'pp-sect');
        pl.appendChild(el('div', 'pp-sect-t', '明日计划三价 <i>点数字可改</i>'));
        var b3 = el('div', 'pp-big3');
        [['b', '买点', s.buy, s.buyNote], ['s', '卖点', s.sell, s.sellNote], ['t', '止损', s.stop, s.stopNote]].forEach(function (x) {
            var cell = el('div', 'pp-big ' + x[0]);
            cell.innerHTML = '<em>' + x[1] + '</em><b>' + (x[2] > 0 ? Number(x[2]).toFixed(2) : '—') + '</b><i>' + (x[3] || (x[2] > 0 ? '' : '未填')) + '</i>';
            cell.onclick = function () { ui.view = 'edit'; ui.code = s.code; render(scroll.parentNode); };
            b3.appendChild(cell);
        });
        pl.appendChild(b3);
        var editBtn = el('div', 'pp-inline-btn', '编辑计划');
        editBtn.onclick = function () { ui.view = 'edit'; ui.code = s.code; render(scroll.parentNode); };
        pl.appendChild(editBtn);
        scroll.appendChild(pl);

        /* 我的判断 */
        var mine = el('div', 'pp-sect');
        mine.appendChild(el('div', 'pp-sect-t', '我的判断 <i>手动填写</i>'));
        mine.appendChild(el('div', 'pp-kv', '<em>位置</em><span>' + (s.pos ? posLabel(s.pos) : '未选') + '</span>'));
        mine.appendChild(el('div', 'pp-kv', '<em>趋势</em><span>' + (s.trend ? trendLabel(s.trend) : '未选') + '</span>'));
        mine.appendChild(el('div', 'pp-kv', '<em>量能</em><span>' + (s.volNote || '未填') + '</span>'));
        mine.appendChild(el('div', 'pp-kv', '<em>指标</em><span>' + (s.indNote || '未填') + '</span>'));
        mine.appendChild(el('div', 'pp-kv', '<em>题材</em><span>' + (s.theme || '未填') + '</span>'));
        mine.appendChild(el('div', 'pp-kv', '<em>人气</em><span>' +
            ((s.auto && s.auto.popRank) ? ('热榜 #' + s.auto.popRank) : (s.popManual ? ('手填 #' + s.popManual) : (ui.hotTotal ? ('热榜 ' + ui.hotTotal + '+，可手填') : '未取到'))) + '</span>'));
        scroll.appendChild(mine);

        /* 自动参考 */
        var au = el('div', 'pp-sect');
        au.appendChild(el('div', 'pp-sect-t', '盘面自动参考 <i>只做参考，不参与打分</i>'));
        var a = s.auto || {};
        var alines = [];
        if (a.position) alines.push('位置：' + a.position);
        if (a.trendTxt) alines.push('趋势：' + a.trendTxt + '（自动判断 <b>' + (a.trendCls === 'up' ? '多头' : a.trendCls === 'down' ? '空头' : '盘整') + '</b>）');
        if (a.volume) alines.push('量能：' + a.volume);
        if (a.indicator) alines.push('指标：' + a.indicator);
        if (a.pop) alines.push('人气：' + a.pop + (a.turn != null ? ' · 换手 ' + Number(a.turn).toFixed(2) + '%' : ''));
        if (a.finance) alines.push('业绩：' + a.finance);
        if (alines.length) au.appendChild(el('div', 'pp-auto', alines.join('<br>')));
        else au.appendChild(el('div', 'pp-auto dim', '还没刷新自动数据，点下面「刷新数据」生成。'));
        scroll.appendChild(au);

        /* 雷区 */
        var rk = s.risk;
        if (rk) {
            var rb = el('div', 'pp-sect');
            rb.appendChild(el('div', 'pp-sect-t', '雷区扫描 <i>同花顺公告</i>'));
            var body = el('div', 'pp-risk' + (rk.level === 'hard' ? ' hard' : (rk.level === 'soft' ? ' soft' : '')));
            var lines = [];
            if (rk.level === 'hard') lines.push('<b>⛔ 查到大雷</b>');
            else if (rk.level === 'soft') lines.push('<b>⚠ 有监管类公告（提示）</b>');
            else if (rk.checked) lines.push('<b class="ok">✓ 近期公告未见立案 / 退市等大雷</b>');
            else lines.push('<b>未核查</b>' + (rk.note ? '：' + rk.note : ''));
            (rk.hard || []).slice(0, 3).forEach(function (x) { lines.push('<div class="pp-risk-i">' + (x.date || '') + ' ' + x.title + '</div>'); });
            (rk.soft || []).slice(0, 3).forEach(function (x) { lines.push('<div class="pp-risk-i soft">' + (x.date || '') + ' ' + x.title + '</div>'); });
            body.innerHTML = lines.join('');
            rb.appendChild(body);
            scroll.appendChild(rb);
        } else {
            var rp = el('div', 'pp-sect');
            rp.appendChild(el('div', 'pp-sect-t', '雷区扫描 <i>同花顺公告</i>'));
            rp.appendChild(el('div', 'pp-auto dim', '还没扫过公告，点下面「刷新数据」会查立案/退市风险。业绩亏损只提示，不否决。'));
            scroll.appendChild(rp);
        }

        /* 持仓：继续持有理由 */
        if (s.tier === 'hold') {
            var hb = el('div', 'pp-sect');
            var stopAlert = s.stop > 0 && s.price != null && Number(s.price) < s.stop;
            hb.appendChild(el('div', 'pp-sect-t', (stopAlert ? '⚠ 已破止损 · ' : '') + '继续持有理由 <i>存档供复盘</i>'));
            var ta = el('textarea', 'pp-ta');
            ta.placeholder = '写下此刻继续持有的理由…';
            hb.appendChild(ta);
            var saveBtn = el('div', 'pp-inline-btn', '存档理由');
            hb.appendChild(saveBtn);
            var hl = el('div', 'pp-hlist');
            hb.appendChild(hl);
            function paintH() {
                hl.innerHTML = (s.holdReasons || []).slice().reverse().map(function (r) {
                    return '<div class="pp-hitem"><i>' + r.at + (r.price != null ? ' · 价' + r.price : '') + '</i>' + r.text + '</div>';
                }).join('') || '<div class="pp-auto dim">暂无存档</div>';
            }
            saveBtn.onclick = function () {
                var txt = ta.value.trim();
                if (txt.length < 2) { T.toast('请填写理由', 'err'); return; }
                s.holdReasons = s.holdReasons || [];
                s.holdReasons.push({ text: txt, at: T.todayKey(), price: s.price });
                save(); ta.value = ''; paintH();
            };
            paintH();
            scroll.appendChild(hb);
        }

        /* 操作 */
        var act = el('div', 'pp-act');
        var refresh = el('div', 'pp-act-i primary', ui.loading ? '刷新中…' : '↻ 刷新数据');
        refresh.onclick = function () { if (!ui.loading) refreshAuto(scroll.parentNode, s); };
        act.appendChild(refresh);

        if (s.tier === 'watch') {
            var toReady = el('div', 'pp-act-i', '移入明日计划');
            toReady.onclick = function () {
                if (!planComplete(s)) { T.toast('先把买点/卖点/止损填全', 'err'); return; }
                if (vetoOf(s)) { T.toast('有空头否决或硬雷，不能进明日计划', 'err'); return; }
                s.tier = 'ready'; s.planAt = s.planAt || T.todayKey(); save(); ui.tier = 'ready'; ui.view = 'list'; render(scroll.parentNode);
            };
            act.appendChild(toReady);
        } else if (s.tier === 'ready') {
            var toHold = el('div', 'pp-act-i', '移入持仓');
            toHold.onclick = function () { s.tier = 'hold'; save(); ui.tier = 'hold'; ui.view = 'list'; render(scroll.parentNode); };
            act.appendChild(toHold);
            var backW = el('div', 'pp-act-i', '退回候选');
            backW.onclick = function () { s.tier = 'watch'; save(); ui.tier = 'watch'; ui.view = 'list'; render(scroll.parentNode); };
            act.appendChild(backW);
        } else {
            var backR = el('div', 'pp-act-i', '退回明日计划');
            backR.onclick = function () { s.tier = 'ready'; save(); ui.tier = 'ready'; ui.view = 'list'; render(scroll.parentNode); };
            act.appendChild(backR);
        }
        var del = el('div', 'pp-act-i danger', '删除');
        del.onclick = function () {
            T.confirm('删除 ' + s.name + ' 及它的计划？', '删除', '取消').then(function (ok) {
                if (!ok) return;
                delete db.stocks[s.code]; save();
                ui.view = 'list'; T.toast('已删除 ' + s.name); render(scroll.parentNode);
            });
        };
        act.appendChild(del);
        scroll.appendChild(act);
        scroll.appendChild(el('div', 'pp-foot', '手动判断靠自己，自动数据只能当参考 · 硬雷=立案/退市风险，业绩亏损只提示'));
    }

    /* ---------- 编辑（加票 / 改计划） ---------- */
    function renderEdit(scroll) {
        var isNew = !ui.code;
        var s = isNew ? null : db.stocks[ui.code];

        /* 加票：先搜索 */
        if (isNew && !s) {
            var top0 = el('div', 'pp-top');
            var back0 = el('span', 'pp-back', '‹ 返回');
            back0.onclick = function () { ui.view = 'list'; render(scroll.parentNode); };
            top0.appendChild(back0);
            top0.appendChild(el('span', 'pp-top-name', '<b>添加股票</b>'));
            scroll.appendChild(top0);

            var box = el('div', 'pp-search');
            var inp = el('input', 'pp-search-inp');
            inp.type = 'text';
            inp.placeholder = '输入代码 / 名称 / 拼音，选中后填判断';
            inp.value = ui.query;
            box.appendChild(inp);
            var res = el('div', 'pp-sres');
            box.appendChild(res);
            scroll.appendChild(box);
            scroll.appendChild(el('div', 'pp-foot', '加进来先落在「候选」，位置和趋势选完、三价填全后自动进「明日计划」'));

            var timer = null;
            function paintRes(list) {
                res.innerHTML = '';
                list.forEach(function (r) {
                    var it = el('div', 'pp-sitem');
                    it.innerHTML = '<span><b>' + r.name + '</b> <i>' + r.code + ' · ' + r.type + '</i></span>';
                    var inPool = !!db.stocks[r.code];
                    var btn = el('span', 'pp-sadd' + (inPool ? ' done' : ''), inPool ? '已有' : '选择');
                    btn.onclick = function () {
                        var st = stock(r.code, r.name);
                        save();
                        ui.code = st.code; ui.query = ''; ui.sres = [];
                        render(scroll.parentNode);
                    };
                    it.appendChild(btn);
                    res.appendChild(it);
                });
                if (!list.length && inp.value.trim()) {
                    var kw = inp.value.trim();
                    if (/^\d{6}$/.test(kw)) {
                        var it2 = el('div', 'pp-sitem');
                        it2.innerHTML = '<span><b>' + kw + '</b> <i>按代码直接加入（名称稍后自动补）</i></span>';
                        var b2 = el('span', 'pp-sadd', db.stocks[kw] ? '已有' : '选择');
                        b2.onclick = function () {
                            var st = stock(kw, kw); save();
                            ui.code = st.code; ui.query = ''; ui.sres = [];
                            resolveName(st, scroll.parentNode);
                            render(scroll.parentNode);
                        };
                        it2.appendChild(b2);
                        res.appendChild(it2);
                    } else {
                        res.innerHTML = '<div class="pp-auto dim">无匹配 A 股（可只输 6 位代码直接加入）</div>';
                    }
                }
            }
            var seq = 0, lastOk = '';
            inp.oninput = function () {
                ui.query = inp.value;
                clearTimeout(timer);
                timer = setTimeout(function () {
                    var kw = inp.value.trim();
                    var my = ++seq;
                    if (!kw) { ui.sres = []; paintRes([]); return; }
                    search(kw, function (list) {
                        if (my !== seq) return;                    /* 后面还有一次更新的搜索，丢掉旧结果 */
                        if (inp.value.trim() !== kw) return;       /* 输入已改，别用旧词结果盖住新词 */
                        if (!list.length && kw === lastOk) return; /* 同一个词上次搜到了、这次空了（限流），保留原列表 */
                        if (list.length) lastOk = kw;
                        ui.sres = list;
                        paintRes(list);
                    });
                }, 320);
            };
            if (ui.sres && ui.sres.length) paintRes(ui.sres);
            return;
        }
        if (!s) { ui.view = 'list'; render(scroll.parentNode); return; }

        var top = el('div', 'pp-top');
        var back = el('span', 'pp-back', '‹ 返回');
        back.onclick = function () { ui.view = db.stocks[s.code] ? 'detail' : 'list'; render(scroll.parentNode); };
        top.appendChild(back);
        top.appendChild(el('span', 'pp-top-name', '<b>' + (s.name || '待补名称') + '</b> ' + s.code));
        scroll.appendChild(top);

        var sh = el('div', 'pp-ehead');
        sh.innerHTML = '<b>' + (s.name || '待补名称') + '</b><span>' + s.code + '</span>' +
            '<em class="' + (Number(s.pct) > 0 ? 'up' : (Number(s.pct) < 0 ? 'down' : '')) + '">' +
            (s.price != null ? Number(s.price).toFixed(2) + ' ' + pctTxt(s.pct) : '—') + '</em>';
        scroll.appendChild(sh);

        /* 位置 */
        var f1 = el('div', 'pp-fld');
        f1.appendChild(el('div', 'pp-fld-h', '<b>位置</b><i>必选</i>' +
            (s.auto && s.auto.n ? '<span class="pp-ref">参考 ' + s.auto.n.posPct.toFixed(0) + '%位</span>' : '')));
        var o1 = el('div', 'pp-opts');
        POS.forEach(function (p) {
            var b = el('div', 'pp-opt pos-' + p[0] + (s.pos === p[0] ? ' on' : ''), p[1]);
            b.onclick = function () { s.pos = p[0]; save(); paintOpts(); };
            o1.appendChild(b);
        });
        f1.appendChild(o1);
        if (s.auto && s.auto.position) f1.appendChild(el('div', 'pp-ref2', '自动：' + s.auto.position));
        scroll.appendChild(f1);

        /* 趋势 */
        var f2 = el('div', 'pp-fld');
        f2.appendChild(el('div', 'pp-fld-h', '<b>趋势</b><i>必选</i>' +
            (s.auto && s.auto.trendCls ? '<span class="pp-ref">参考 ' + (s.auto.trendCls === 'up' ? '多头排列' : s.auto.trendCls === 'down' ? '空头排列' : '盘整') + '</span>' : '')));
        var o2 = el('div', 'pp-opts');
        TREND.forEach(function (t) {
            var b = el('div', 'pp-opt tr-' + t[0] + (s.trend === t[0] ? ' on' : ''), t[1]);
            b.onclick = function () { s.trend = t[0]; save(); paintOpts(); };
            o2.appendChild(b);
        });
        f2.appendChild(o2);
        if (s.auto && s.auto.trendTxt) f2.appendChild(el('div', 'pp-ref2', '自动：' + s.auto.trendTxt));
        scroll.appendChild(f2);

        /* 量能 / 指标 */
        function textField(label, hint, key, refKey) {
            var f = el('div', 'pp-fld');
            f.appendChild(el('div', 'pp-fld-h', '<b>' + label + '</b><i>' + hint + '</i>' +
                (s.auto && s.auto[refKey] ? '<span class="pp-ref">参考 ' + String(s.auto[refKey]).split(' · ').slice(0, 2).join(' ') + '</span>' : '')));
            var ta = el('textarea', 'pp-ta');
            ta.placeholder = label === '量能' ? '例：温和放量 1.4 倍，5 日均量 1.2 万手，尾盘有承接' : '例：MACD 零上二次金叉，KDJ 高位钝化不追高';
            ta.value = s[key] || '';
            ta.oninput = function () { s[key] = ta.value; save(); };
            f.appendChild(ta);
            scroll.appendChild(f);
        }
        textField('量能', '自己写', 'volNote', 'volume');
        textField('指标', '自己写', 'indNote', 'indicator');

        /* 炒作题材 */
        var ft = el('div', 'pp-fld');
        ft.appendChild(el('div', 'pp-fld-h', '<b>炒作题材</b><i>自己写，列表里显示标签</i>'));
        var tht = el('input', 'pp-note-inp pp-theme-inp');
        tht.type = 'text'; tht.placeholder = '例：机器人 / 算力 / 固态电池';
        tht.value = s.theme || '';
        tht.oninput = function () { s.theme = tht.value; save(); };
        ft.appendChild(tht);
        scroll.appendChild(ft);

        /* 人气名次手填 */
        var fp = el('div', 'pp-fld');
        fp.appendChild(el('div', 'pp-fld-h', '<b>人气名次</b><i>热榜前 100 外自己填</i>' +
            ((s.auto && s.auto.popRank) ? '<span class="pp-ref">热榜 #' + s.auto.popRank + '</span>' : (ui.hotTotal ? '<span class="pp-ref">热榜 ' + ui.hotTotal + '+</span>' : ''))));
        var pn = el('div', 'pp-3in one');
        var pc = el('div', 'pp-3c');
        pc.appendChild(el('em', '', '名次'));
        var pin = el('input', 'pp-num');
        pin.type = 'number'; pin.inputMode = 'numeric'; pin.placeholder = '如 156';
        pin.value = s.popManual || '';
        pin.onchange = function () {
            var v = String(pin.value).replace(/\D/g, '');
            s.popManual = v ? Number(v) : '';
            save();
            if (s.auto && s.auto.popRank) T.toast('热榜有名次时以热榜为准', 'ok');
        };
        pc.appendChild(pin);
        pc.appendChild(el('i', '', '留空表示不填'));
        pn.appendChild(pc);
        fp.appendChild(pn);
        scroll.appendChild(fp);

        /* 三价 */
        var f3 = el('div', 'pp-fld');
        f3.appendChild(el('div', 'pp-fld-h', '<b>明日计划三价</b><i>买点 / 卖点 / 止损</i>'));
        var row = el('div', 'pp-3in');
        [['buy', 'b', '买点'], ['sell', 's', '卖点'], ['stop', 't', '止损']].forEach(function (x) {
            var cell = el('div', 'pp-3c ' + x[1]);
            cell.appendChild(el('em', '', x[2]));
            var inp = el('input', 'pp-num');
            inp.type = 'number'; inp.step = '0.01'; inp.inputMode = 'decimal'; inp.placeholder = '价格';
            inp.value = s[x[0]] != null ? Number(s[x[0]]).toFixed(2) : '';
            inp.onchange = function () { s[x[0]] = inp.value === '' ? null : Number(inp.value); save(); paintOpts(); };
            cell.appendChild(inp);
            var nt = el('input', 'pp-note-inp');
            nt.type = 'text'; nt.placeholder = '依据（可空）';
            nt.value = s[x[0] + 'Note'] || '';
            nt.oninput = function () { s[x[0] + 'Note'] = nt.value; save(); };
            cell.appendChild(nt);
            row.appendChild(cell);
        });
        f3.appendChild(row);

        var quick = el('div', 'pp-quick');
        [['买点用现价', function () {
            if (s.price == null) { T.toast('现价还没取到，先刷新数据', 'err'); return; }
            s.buy = Number(s.price); s.buyNote = '当日现价'; save(); paintOpts(); render(scroll.parentNode);
        }], ['止损用 MA20', function () {
            if (!(s.auto && s.auto.n && s.auto.n.ma20)) { T.toast('先刷新数据才有 MA20', 'err'); return; }
            s.stop = Math.round(s.auto.n.ma20 * 100) / 100; s.stopNote = 'MA20 破位'; save(); paintOpts(); render(scroll.parentNode);
        }], ['卖点用前高', function () {
            if (!(s.auto && s.auto.n && s.auto.n.hi20)) { T.toast('先刷新数据才有 20 日高点', 'err'); return; }
            s.sell = Math.round(s.auto.n.hi20 * 100) / 100; s.sellNote = '20 日前高'; save(); paintOpts(); render(scroll.parentNode);
        }]].forEach(function (q) {
            var b = el('div', 'pp-qbtn', q[0]);
            b.onclick = q[1];
            quick.appendChild(b);
        });
        f3.appendChild(quick);
        if (!(s.auto && s.auto.n)) {
            var rf = el('div', 'pp-inline-btn', '先拉一次盘面数据（生成自动参考 + 现价）');
            rf.onclick = function () { refreshAuto(scroll.parentNode, s); };
            f3.appendChild(rf);
        }
        scroll.appendChild(f3);

        var saveBtn = el('div', 'pp-save', '保存到明日计划');
        saveBtn.onclick = function () {
            if (!s.pos) { T.toast('位置必选', 'err'); return; }
            if (!s.trend) { T.toast('趋势必选', 'err'); return; }
            if (s.buy > 0 || s.sell > 0 || s.stop > 0) {
                if (!planComplete(s)) { T.toast('三价要么填全，要么先都留空', 'err'); return; }
                if (s.buy > 0 && s.stop > 0 && s.stop >= s.buy) { T.toast('止损价应低于买点', 'err'); return; }
                if (s.sell > 0 && s.buy > 0 && s.sell <= s.buy) { T.toast('卖点应高于买点', 'err'); return; }
            }
            s.planAt = T.todayKey();
            s.tier = autoTier(s);
            save();
            T.toast('已保存 · ' + tierLabel(s.tier), 'ok');
            ui.view = db.stocks[s.code] ? 'detail' : 'list';
            render(scroll.parentNode);
        };
        scroll.appendChild(saveBtn);

        function paintOpts() {
            [].slice.call(o1.children).forEach(function (b, i) { b.classList.toggle('on', POS[i][0] === s.pos); });
            [].slice.call(o2.children).forEach(function (b, i) { b.classList.toggle('on', TREND[i][0] === s.trend); });
        }
    }

    /* ---------- 刷新 ---------- */
    function refreshQuotes(root) {
        var codes = Object.keys(db.stocks);
        if (!codes.length) return;
        var needQuote = !ui.quotesBusy && (Date.now() - (ui.quotesAt || 0) > 60000);
        var needHot = !ui.hotBusy && (Date.now() - (ui.hotAt || 0) > 60000);
        if (!needQuote && !needHot) return;
        if (needQuote) { ui.quotesBusy = true; ui.quotesAt = Date.now(); }
        if (needHot) { ui.hotBusy = true; ui.hotAt = Date.now(); }
        var changed = false;
        var pQuote = needQuote ? fetchQuotes(codes).then(function (q) {
            ui.quotesBusy = false;
            codes.forEach(function (c) {
                var s = db.stocks[c], pq = q && q[c];
                if (!pq) return;
                if (pq.price != null && (s.price !== pq.price || s.pct !== pq.pct)) { s.price = pq.price; s.pct = pq.pct; changed = true; }
                if (pq.name && (!s.name || s.name === s.code)) { s.name = pq.name; changed = true; }
            });
        }).catch(function () { ui.quotesBusy = false; }) : Promise.resolve();
        var pHot = needHot ? hotRanks(false).then(function (h) {
            ui.hotBusy = false;
            var map = (h && h.map) || {};
            ui.hotTotal = Object.keys(map).length;
            codes.forEach(function (c) {
                var s = db.stocks[c];
                s.auto = s.auto || {};
                var rk = map[c] || 0;
                if (s.auto.popRank !== rk) { s.auto.popRank = rk; s.auto.pop = rk ? ('人气 #' + rk) : ''; changed = true; }
            });
        }).catch(function () { ui.hotBusy = false; }) : Promise.resolve();
        Promise.all([pQuote, pHot]).then(function () {
            if (changed) { save(); if (ui.view === 'list' && root) render(root); }
        });
    }

    function refreshAuto(root, s) {
        ui.loading = true;
        T.toast('正在拉取盘面数据…');
        Promise.all([
            fetchKline(s.code).catch(function (e) { return { err: e }; }),
            fetchQuote(s.code).catch(function () { return { code: s.code }; }),
            fetchFinance(s.code).catch(function () { return null; }),
            fetchRisk(s.code, s.name).catch(function () { return { checked: false, level: 'none', hard: [], soft: [], note: '公告核查失败' }; }),
            hotRanks(false)
        ]).then(function (res) {
            var kl = res[0], quote = res[1], fin = res[2], risk = res[3], hot = res[4] || { map: {} };
            ui.loading = false;
            s.risk = risk;
            if (!kl || kl.err || !kl.bars || !kl.bars.length) {
                var THS = window.__YZ_THS__;
                T.toast((THS && THS.has()) ? '日线没取到（官方+东财都失败），换网络再试' : '东财日线不可达，到「我的」填同花顺 Key', 'err');
                render(root);
                return;
            }
            if (kl.name && (!s.name || s.name === s.code)) s.name = kl.name;
            if (quote.price != null) { s.price = quote.price; s.pct = quote.pct; }
            quote.code = s.code;
            s.auto = computeAuto(kl.bars, quote, hot, fin);
            s.autoAt = T.todayKey();
            save();
            render(root);
            T.toast('盘面数据已更新', 'ok');
        }).catch(function (e) {
            ui.loading = false;
            T.toast('刷新失败：' + (e && e.message ? e.message : '网络异常'), 'err');
            render(root);
        });
    }

    /* ---------- 对外 ---------- */
    window.__renderPool = function (container) {
        if (!container) return;
        ui.view = 'list';
        ui.calTried = false;
        try { render(container); fillNames(container); } catch (ex) {
            container.innerHTML = '<div class="pp-scroll"><div class="pp-veto" style="margin-top:30px">股票池渲染出错：' +
                (ex && ex.message ? ex.message : '未知错误') + '<br><br>请点底部「我的」→ 数据备份先导出一份，再反馈这张截图。</div></div>';
            if (window.__YZ_SHOW_ERR__) window.__YZ_SHOW_ERR__(ex && ex.stack ? ex.stack : String(ex), 'pool-render');
        }
    };

    window.__YZ_POOL__ = {
        add: function (code, name) {
            var existed = !!db.stocks[String(code).replace(/\D/g, '')];
            var s = stock(code, name);
            if (!s) return false;
            save();
            if (!s.name || s.name === s.code) resolveName(s, document.getElementById('modPool'));
            if (!existed) {
                T.toast('已加入候选：' + s.name + '（到股票池补位置/趋势/三价）', 'ok');
                ui.view = 'edit'; ui.code = s.code;
                var c = document.getElementById('modPool');
                if (c && window.__YZ_APP__ && window.__YZ_APP__.module === 'pool') render(c);
            }
            return true;
        },
        open: function (code) {
            if (db.stocks[code]) { ui.view = 'detail'; ui.code = code; }
        },
        data: function () { return db; },
        importData: function (obj) {
            if (!obj) return false;
            var src = obj.stocks ? obj : (obj.pool && obj.pool.stocks ? obj.pool : null);
            if (!src) return false;
            /* 旧版（六项检查）备份自动迁移 */
            var first = src.stocks[Object.keys(src.stocks)[0]] || {};
            if (first.checks) db = migrate(src);
            else { db = { stocks: {} }; Object.keys(src.stocks).forEach(function (k) { db.stocks[k] = norm(src.stocks[k]); }); }
            save();
            return true;
        },
        refresh: function () { var c = document.getElementById('modPool'); if (c) { ui.view = 'list'; render(c); } }
    };
})();
