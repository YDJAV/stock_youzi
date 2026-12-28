/* ============================================================
   游资动向 · 题材雷达
   1) 龙虎榜资金按「概念板块」聚合 → 一眼看出大资金主攻方向
   2) 涨停池按「概念板块」聚合 → 当日最强题材梯队
   3) 个股封板强度评分（封板时间 / 炸板次数 / 封单比）
   数据源（均返回 Access-Control-Allow-Origin: *，可直连）
   - push2.eastmoney.com/api/qt/clist/get  概念板块列表（含涨幅、主力净额）
   - push2.eastmoney.com/api/qt/slist/get  个股所属板块
   - push2ex.eastmoney.com/getTopicZTPool  涨停池
   - applhb.longhuvip.com/w1/api/index.php 龙虎榜
   ============================================================ */
(function () {
    'use strict';

    var API_CONCEPT = 'https://push2.eastmoney.com/api/qt/clist/get';
    var API_SLIST   = 'https://push2.eastmoney.com/api/qt/slist/get';
    var API_ZT      = 'https://push2ex.eastmoney.com/getTopicZTPool';
    var API_LHB     = 'https://applhb.longhuvip.com/w1/api/index.php';
    var EM_UT       = '7eea3edcaed734bea9cbfc24409ed989';

    var LS_META = 'yz_concept_meta_v2';
    var LS_MAP  = 'yz_stock_concept_v2';
    var LS_SNAP = 'yz_snap_';
    var SNAP_KEEP = 15;

    /* 非题材的泛标签 / 风格统计 / 财务指标标签，聚合时剔除，
       避免“昨日涨停”“小盘股”“连续亏损”“标准普尔”这类板块霸榜 */
    var NOISE = ['昨日', '今日', '近期', '新高', '新低',
        '融资融券', '转融通', '两融', '深股通', '沪股通', '北向',
        '重仓', '持股', '调研', '基金重仓', '基金减仓', '基金增仓',
        '证金', '汇金', 'QFII', '社保', '养老金', '券商重仓', '保险重仓', '信托重仓',
        'MSCI', '富时', '标准普尔', '标普', '罗素', '中证', '上证', '深证',
        '创业板综', '创业成份', '深成500', '央视50', '茅指数',
        '转债标的', 'AB股', 'AH股', 'B股',
        '次新', '小盘', '大盘', '中盘', '微盘',
        '风险提示', '风险', '连续', '亏损', '久不', '分红', '股息',
        '首亏', '扭亏', '中报', '年报', '季报', '净利', '营收', '营业收入',
        '多板', '成长', '价值', '蓝筹',
        '预盈预增', '预亏预减', '业绩', '破净', '破发', '低估',
        '高股息', '红利', '高送转', '送转', '填权', '百元股', '低价股', '超跌',
        '壳资源', 'ST', 'st', '退市', '面值', '摘帽', '戴帽',
        '减持', '增持', '解禁', '回购', '股权', '举牌',
        '股权激励', '员工持股', '定增', '股权转让', '独角兽', '分拆上市',
        '参股新三板', '商誉', '质押', '担保', '诉讼', '重整',
        '每股', '净资产', '毛利率', '现金流', '市盈率', '市净率', '市销率',
        '预收', '补贴', '税收', '汇兑', '政府补助', '出口退税',
        '东方财富', '热股', '人气', '龙虎', '增发', '破发',
        '成交', '换手', '振幅', '量比', '资金流', '主力',
        /* 统计/风格类板块（股东户数增加、题材股、连板梯队等），非可交易题材 */
        '股东', '户数', '家数', '题材股', '概念股', '连板', '断板', '炸板',
        '首板', '二板', '三板', '高标', '中军', '龙头股', '活跃股', '权重股',
        '成分股', '成份股', '涨停', '跌停', '昨日涨停', '近期新高', '机构', '游资',
        '散户', '主力动向', '资金', '北向资金', '融资', '融券'];

    function isNoise(name) {
        if (/板块$/.test(name)) return true;   // 地域板块（广东板块、四川板块…）
        for (var i = 0; i < NOISE.length; i++) {
            if (name.indexOf(NOISE[i]) >= 0) return true;
        }
        return false;
    }

    function todayKey() {
        var d = new Date();
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }
    function pad(n) { return n < 10 ? '0' + n : '' + n; }

    function readJSON(key, def) {
        try {
            var s = localStorage.getItem(key);
            if (!s) return def;
            return JSON.parse(s);
        } catch (e) { return def; }
    }
    function writeJSON(key, val) {
        try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
    }

    function fetchJSON(url, ms, retry) {
        ms = ms || 12000;
        if (retry == null) retry = 1;
        if (typeof fetch !== 'function') return Promise.reject(new Error('fetch 不可用'));
        var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
        var timer = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) {} } }, ms);
        var opt = { cache: 'no-store', credentials: 'omit' };
        if (ctl) opt.signal = ctl.signal;
        return fetch(url, opt).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.text();
        }).then(function (t) {
            clearTimeout(timer);
            try { return JSON.parse(t); } catch (e) {
                var m = t.match(/^[\w$.]+\(([\s\S]*)\);?\s*$/);
                if (m) return JSON.parse(m[1]);
                throw e;
            }
        }).catch(function (e) {
            clearTimeout(timer);
            if (retry > 0) {
                return new Promise(function (r) { setTimeout(r, 700); })
                    .then(function () { return fetchJSON(url, ms, retry - 1); });
            }
            throw e;
        });
    }

    /* 限制并发，避免一次性打几十个请求 */
    function eachLimit(arr, limit, worker) {
        return new Promise(function (resolve) {
            var i = 0, active = 0, done = 0, n = arr.length;
            if (!n) { resolve(); return; }
            function tick() {
                while (active < limit && i < n) {
                    var item = arr[i];
                    i++; active++;
                    (function (it) {
                        var p;
                        try { p = worker(it); } catch (e) { p = Promise.reject(e); }
                        p.then(function () {
                            active--; done++;
                            if (done >= n) resolve(); else tick();
                        }, function () {
                            active--; done++;
                            if (done >= n) resolve(); else tick();
                        });
                    })(item);
                }
            }
            tick();
        });
    }

    /* ---------- 概念板块全集（名称 / 涨幅 / 主力净额） ---------- */
    var metaCache = null;
    function loadConceptMeta() {
        if (metaCache) return Promise.resolve(metaCache);
        var cached = readJSON(LS_META, null);
        if (cached && cached.date === todayKey() && cached.map) {
            metaCache = cached;
            return Promise.resolve(cached);
        }
        function page(pn) {
            return fetchJSON(API_CONCEPT + '?pn=' + pn + '&pz=100&po=1&np=1&fltt=2&invt=2' +
                '&fid=f3&fs=m:90+t:3&fields=f12,f14,f3,f62');
        }
        return page(1).then(function (first) {
            var total = (first && first.data && first.data.total) || 0;
            var pages = [first];
            var need = Math.min(Math.ceil(total / 100), 8);
            var chain = Promise.resolve();
            for (var p = 2; p <= need; p++) {
                (function (pp) {
                    chain = chain.then(function () {
                        return page(pp).then(function (j) { pages.push(j); }, function () {});
                    });
                })(p);
            }
            return chain.then(function () {
                var map = {}, chg = {}, net = {}, rev = {};
                pages.forEach(function (j) {
                    var d = j && j.data && j.data.diff;
                    if (!d) return;
                    var arr = Array.isArray(d) ? d : Object.keys(d).map(function (k) { return d[k]; });
                    arr.forEach(function (x) {
                        if (!x || !x.f12) return;
                        map[x.f12] = x.f14;
                        chg[x.f12] = x.f3;
                        net[x.f12] = x.f62;
                        rev[x.f14] = x.f12;
                    });
                });
                return loadIndustryMap().then(function (ind) {
                    metaCache = { date: todayKey(), map: map, chg: chg, net: net, rev: rev, ind: ind };
                    writeJSON(LS_META, metaCache);
                    return metaCache;
                });
            });
        });
    }

    /* 行业板块集合：概念为空的股票退回到所属行业，避免从题材榜凭空消失 */
    function loadIndustryMap() {
        function page(pn) {
            return fetchJSON(API_CONCEPT + '?pn=' + pn + '&pz=100&po=1&np=1&fltt=2&invt=2' +
                '&fid=f3&fs=m:90+t:2&fields=f12,f14');
        }
        var ind = {};
        return page(1).then(function (j) {
            var d = j && j.data && j.data.diff;
            if (d) {
                var arr = Array.isArray(d) ? d : Object.keys(d).map(function (k) { return d[k]; });
                arr.forEach(function (x) { if (x && x.f12) ind[x.f12] = x.f14; });
            }
            return page(2).then(function (j2) {
                var d2 = j2 && j2.data && j2.data.diff;
                if (d2) {
                    var arr2 = Array.isArray(d2) ? d2 : Object.keys(d2).map(function (k) { return d2[k]; });
                    arr2.forEach(function (x) { if (x && x.f12) ind[x.f12] = x.f14; });
                }
                return ind;
            }, function () { return ind; });
        }, function () { return ind; });
    }

    /* ---------- 个股 → 概念 ---------- */
    var stockMap = readJSON(LS_MAP, {}) || {};
    var stockMapDirty = false;
    var saveTimer = null;

    function flushStockMap() {
        if (!stockMapDirty) return;
        stockMapDirty = false;
        writeJSON(LS_MAP, stockMap);
    }

    function marketOf(code) {
        code = String(code);
        if (/^(6|9)/.test(code)) return 1;   // 沪市（含 688 / 900）
        return 0;                             // 深市、北交所
    }

    function loadStockConcepts(code, meta) {
        var key = String(code);
        if (stockMap[key]) return Promise.resolve(stockMap[key]);
        var metaSet = (meta && meta.map) || {};
        var secid = marketOf(key) + '.' + key;
        return fetchJSON(API_SLIST + '?spt=3&fltt=1&invt=2&fields=f12,f14,f3&secid=' + secid +
                '&pn=1&pz=60&po=0&fid=f3', 9000)
            .then(function (j) {
                var d = j && j.data && j.data.diff;
                if (!d) return [];
                var arr = Array.isArray(d) ? d : Object.keys(d).map(function (k) { return d[k]; });
                var names = [];
                var industry = '';
                arr.forEach(function (x) {
                    if (!x || !x.f12) return;
                    /* 有板块全集时用标准名（可判定类型）；接口异常时退回 slist 自带名称 */
                    var n = metaSet[x.f12] || x.f14;
                    if (n && names.indexOf(n) < 0 && !isNoise(n) && names.length < 8) names.push(n);
                    if (!industry && meta && meta.ind && meta.ind[x.f12]) industry = meta.ind[x.f12];
                });
                if (!names.length && industry) names = [industry];
                stockMap[key] = names;
                stockMapDirty = true;
                if (!saveTimer) saveTimer = setTimeout(function () { saveTimer = null; flushStockMap(); }, 1200);
                return names;
            })
            .catch(function () { return []; });
    }

    /* ---------- 原始数据 ---------- */
    function fetchLhb(dateStr) {
        var q = 'st=500&a=GetStockList&c=LongHuBang&Index=0&apiv=w34&Type=2&Time=' +
            String(dateStr).replace(/-/g, '');
        return fetchJSON(API_LHB + '?' + q, 12000).then(function (j) {
            var list = (j && j.list) || [];
            return list.map(function (a) {
                return {
                    code: String(a.ID),
                    name: a.Name,
                    chg: Number(a.IncreaseAmount) || 0,
                    net: Number(a.BuyIn) || 0
                };
            });
        });
    }

    function fetchZT(dateStr) {
        var u = API_ZT + '?ut=' + EM_UT + '&dpt=wz.ztzt&Pageindex=0&Pagesize=500&sort=fbt%3Aasc' +
            '&date=' + String(dateStr).replace(/-/g, '');
        return fetchJSON(u, 12000).then(function (j) {
            var pool = (j && j.data && j.data.pool) || [];
            return pool.map(function (x) {
                return {
                    code: String(x.c),
                    name: x.n,
                    lbc: Number(x.lbc) || 0,
                    fbt: Number(x.fbt) || 0,
                    zbc: Number(x.zbc) || 0,
                    fund: Number(x.fund) || 0,
                    tshare: Number(x.tshare) || 0,
                    hybk: x.hybk || '',
                    chg: Number(x.zdp) || 0
                };
            });
        });
    }

    /* ---------- 封板强度 ---------- */
    function strengthScore(it) {
        var fbt = it.fbt || 0;
        var hh = Math.floor(fbt / 10000);
        var mm = Math.floor((fbt % 10000) / 100);
        var minutes = hh * 60 + mm;
        var openMin = 9 * 60 + 30;
        var timeScore;
        if (!fbt) timeScore = 40;
        else if (minutes <= openMin) timeScore = 100;                      // 竞价 / 开盘秒板
        else timeScore = Math.max(0, 100 - (minutes - openMin) * 0.85);
        var seal = it.tshare > 0 ? (it.fund / it.tshare) * 100 : 0;
        var sealScore = Math.min(100, (seal / 3) * 100);
        var zbcScore = Math.max(0, 100 - (it.zbc || 0) * 22);
        var s = timeScore * 0.45 + sealScore * 0.30 + zbcScore * 0.25;
        return Math.max(0, Math.min(100, Math.round(s)));
    }
    function strengthTag(s) { return s >= 72 ? '强' : (s >= 45 ? '中' : '弱'); }
    function strengthClass(s) { return s >= 72 ? 'st-strong' : (s >= 45 ? 'st-mid' : 'st-weak'); }

    function fmtMoney(v) {
        v = Number(v) || 0;
        var a = Math.abs(v);
        if (a >= 1e8) return (v / 1e8).toFixed(2) + '亿';
        if (a >= 1e4) return (v / 1e4).toFixed(0) + '万';
        return v.toFixed(0);
    }
    function fmtPct(v) {
        v = Number(v) || 0;
        return (v > 0 ? '+' : '') + v.toFixed(2) + '%';
    }
    function signClass(v) { return Number(v) > 0 ? 'up' : (Number(v) < 0 ? 'down' : ''); }

    /* ---------- 聚合 ---------- */
    function aggregateMoney(items, conceptsOf, meta) {
        var byName = {};
        items.forEach(function (it) {
            var cs = conceptsOf(it.code) || [];
            cs.forEach(function (n) {
                var g = byName[n];
                if (!g) { g = byName[n] = { name: n, net: 0, count: 0, stocks: [] }; }
                g.net += it.net;
                g.count++;
                g.stocks.push(it);
            });
        });
        var arr = Object.keys(byName).map(function (n) {
            var g = byName[n];
            var bk = meta && meta.rev ? meta.rev[n] : null;
            g.hasSector = !!bk;
            g.chg = bk && meta.chg ? Number(meta.chg[bk]) || 0 : 0;
            g.mainNet = bk && meta.net ? Number(meta.net[bk]) || 0 : 0;
            g.stocks.sort(function (a, b) { return b.net - a.net; });
            return g;
        });
        /* 净额降序（数值与排序一致，便于横向比较）；净额相同再看家数 */
        arr.sort(function (a, b) { return (b.net - a.net) || (b.count - a.count); });
        return arr;
    }

    function aggregateLimit(items, conceptsOf, meta) {
        var byName = {};
        items.forEach(function (it) {
            var cs = conceptsOf(it.code) || [];
            if (!cs.length && it.hybk) cs = [it.hybk];   // 概念缺失时退回行业，保证不丢票
            var score = strengthScore(it);
            cs.forEach(function (n) {
                var g = byName[n];
                if (!g) { g = byName[n] = { name: n, count: 0, maxLbc: 0, fund: 0, scoreSum: 0, stocks: [] }; }
                g.count++;
                g.maxLbc = Math.max(g.maxLbc, it.lbc || 1);
                g.fund += it.fund || 0;
                g.scoreSum += score;
                g.stocks.push(it);
            });
        });
        var arr = Object.keys(byName).map(function (n) {
            var g = byName[n];
            var bk = meta && meta.rev ? meta.rev[n] : null;
            g.hasSector = !!bk;
            g.chg = bk && meta.chg ? Number(meta.chg[bk]) || 0 : 0;
            g.mainNet = bk && meta.net ? Number(meta.net[bk]) || 0 : 0;
            g.avgScore = g.count ? Math.round(g.scoreSum / g.count) : 0;
            g.stocks.sort(function (a, b) { return (b.lbc - a.lbc) || (strengthScore(b) - strengthScore(a)); });
            return g;
        });
        arr.sort(function (a, b) {
            return (b.count - a.count) || (b.maxLbc - a.maxLbc) || (b.fund - a.fund);
        });
        return arr;
    }

    /* ---------- 渲染 ---------- */
    var state = {
        mode: 'rotation',
        loading: false,
        date: '',
        money: [],
        limit: [],
        error: '',
        updatedAt: '',
        expanded: {}
    };

    function el(tag, cls, html) {
        var d = document.createElement(tag);
        if (cls) d.className = cls;
        if (html != null) d.innerHTML = html;
        return d;
    }

    function renderShell(root) {
        root.innerHTML = '';
        var wrap = el('div', 'tp-wrap');

        var bar = el('div', 'tp-bar');
        var modes = [
            ['rotation', '轮动'], ['hot', '人气'], ['ladder', '连板天梯']
        ];
        modes.forEach(function (m) {
            var b = el('button', 'tp-seg-btn', m[1]);
            b.setAttribute('data-mode', m[0]);
            b.onclick = function () { switchMode(root, m[0]); };
            bar.appendChild(b);
        });

        var refresh = el('button', 'tp-refresh', '刷新');
        refresh.onclick = function () {
            if (state.mode === 'rotation' || state.mode === 'hot' || state.mode === 'ladder') {
                var extra = root.querySelector('#tpExtra');
                if (state.mode === 'rotation' && window.__renderRotation) window.__renderRotation(extra, true);
                else if (state.mode === 'hot' && window.__renderHot) window.__renderHot(extra, true);
                else if (state.mode === 'ladder' && window.__renderLadder) window.__renderLadder(extra, true);
            } else {
                load(root, true);
            }
        };
        bar.appendChild(refresh);

        wrap.appendChild(bar);

        var sum = el('div', 'tp-summary');
        sum.id = 'tpSummary';
        wrap.appendChild(sum);

        var list = el('div', 'tp-list');
        list.id = 'tpList';
        wrap.appendChild(list);

        var foot = el('div', 'tp-foot');
        foot.id = 'tpFoot';
        wrap.appendChild(foot);

        var extra = el('div', 'tp-extra');
        extra.id = 'tpExtra';
        extra.style.display = 'none';
        wrap.appendChild(extra);

        root.appendChild(wrap);
        markSeg(root);
    }

    function markSeg(root) {
        var btns = root.querySelectorAll('.tp-seg-btn');
        for (var i = 0; i < btns.length; i++) {
            if (btns[i].getAttribute('data-mode') === state.mode) btns[i].classList.add('on');
            else btns[i].classList.remove('on');
        }
    }

    function switchMode(root, mode) {
        state.mode = mode;
        markSeg(root);
        var extra = root.querySelector('#tpExtra');
        var sum = root.querySelector('#tpSummary');
        var list = root.querySelector('#tpList');
        var foot = root.querySelector('#tpFoot');
        if (mode === 'rotation' || mode === 'hot' || mode === 'ladder') {
            if (sum) sum.style.display = 'none';
            if (list) list.style.display = 'none';
            if (foot) foot.style.display = 'none';
            if (extra) {
                extra.style.display = 'block';
                if (mode === 'rotation' && window.__renderRotation) window.__renderRotation(extra, false);
                else if (mode === 'hot' && window.__renderHot) window.__renderHot(extra, false);
                else if (mode === 'ladder' && window.__renderLadder) window.__renderLadder(extra, false);
                else extra.innerHTML = '<div class="tp-hint err">模块未加载</div>';
            }
        } else {
            if (extra) extra.style.display = 'none';
            if (sum) sum.style.display = '';
            if (list) list.style.display = '';
            if (foot) foot.style.display = '';
            renderBody(root);
        }
    }

    function renderBody(root) {
        var sum = root.querySelector('#tpSummary');
        var list = root.querySelector('#tpList');
        if (!sum || !list) return;

        if (state.loading) {
            sum.innerHTML = '<span class="tp-hint">正在拉取龙虎榜与概念归属…</span>';
            list.innerHTML = '';
            return;
        }
        if (state.error) {
            sum.innerHTML = '<span class="tp-hint err">' + state.error + '</span>';
            list.innerHTML = '';
            return;
        }

        var data = state.mode === 'money' ? state.money : state.limit;
        if (!data.length) {
            sum.innerHTML = '<span class="tp-hint">当日暂无可聚合的题材数据</span>';
            list.innerHTML = '';
            return;
        }

        /* 摘要 */
        var top = data[0];
        var head;
        if (state.mode === 'money') {
            var totalNet = 0;
            var seen = {};
            state.money.forEach(function (g) {
                g.stocks.forEach(function (s) {
                    if (!seen[s.code]) { seen[s.code] = 1; totalNet += s.net; }
                });
            });
            head = '<div class="tp-sum-line">' + (top.net > 0 ? '今日资金主攻' : '今日资金分歧 · 热度居首为') +
                ' <b>' + top.name + '</b>' +
                '<span class="tp-num ' + signClass(top.net) + '">' + fmtMoney(top.net) + '</span></div>' +
                '<div class="tp-sub">上榜 ' + Object.keys(seen).length + ' 只 · 净买入合计 ' +
                '<span class="' + signClass(totalNet) + '">' + fmtMoney(totalNet) + '</span>' +
                ' · 共 ' + state.money.length + ' 个概念（同一只票可计入多个概念）</div>';
        } else {
            head = '<div class="tp-sum-line">当日最强题材 <b>' + top.name + '</b>' +
                '<span class="tp-num">' + top.count + ' 家涨停</span></div>' +
                '<div class="tp-sub">最高 ' + top.maxLbc + ' 板 · 封单 ' + fmtMoney(top.fund) +
                ' · 强度均值 ' + top.avgScore + ' · 共 ' + state.limit.length + ' 个题材</div>';
        }
        if (state.updatedAt) {
            head += '<div class="tp-time">数据 ' + state.date + ' · ' + state.updatedAt + ' 更新' +
                (state.metaOk ? '' : ' · 板块涨幅接口暂不可用，仅按名称聚合') + '</div>';
        }
        sum.innerHTML = head;

        /* 列表 */
        list.innerHTML = '';
        var limit = state.mode === 'money' ? 40 : 40;
        data.slice(0, limit).forEach(function (g, i) {
            list.appendChild(renderCard(g, i));
        });

        /* 底部：导出 / 导入 / 说明 */
        var foot = root.querySelector('#tpFoot');
        if (foot) {
            foot.innerHTML = '';
            var hint = el('div', 'tp-note',
                '题材按东财概念板块归类，同一只股票可能属于多个概念，各概念均计入。' +
                '标签类概念（昨日涨停、融资融券等）已剔除。');
            foot.appendChild(hint);

            var tools = el('div', 'tp-tools');
            var ex = el('button', 'tp-tool-btn', '导出本地数据');
            ex.onclick = exportData;
            var im = el('button', 'tp-tool-btn', '导入数据');
            im.onclick = importData;
            var cl = el('button', 'tp-tool-btn', '清空缓存概念');
            cl.onclick = function () {
                try { localStorage.removeItem(LS_MAP); localStorage.removeItem(LS_META); } catch (e) {}
                stockMap = {};
                metaCache = null;
                toast('已清空，下次加载会重新拉取');
            };
            tools.appendChild(ex);
            tools.appendChild(im);
            tools.appendChild(cl);
            foot.appendChild(tools);
        }
    }

    function renderCard(g, idx) {
        var card = el('div', 'tp-card' + (idx < 3 ? ' tp-top' : ''));
        var r1 = el('div', 'tp-row1');
        var rank = el('span', 'tp-rank', String(idx + 1));
        var name = el('span', 'tp-name', g.name);
        r1.appendChild(rank);
        r1.appendChild(name);

        var val;
        if (state.mode === 'money') {
            val = el('span', 'tp-val ' + signClass(g.net), fmtMoney(g.net));
        } else {
            val = el('span', 'tp-val', g.count + ' 家');
        }
        r1.appendChild(val);
        card.appendChild(r1);

        var r2 = el('div', 'tp-row2');
        if (state.mode === 'money') {
            r2.innerHTML = '<span>上榜 ' + g.count + ' 只</span>' +
                (g.hasSector ? '<span class="' + signClass(g.chg) + '">板块 ' + fmtPct(g.chg) + '</span>' : '') +
                ((g.hasSector && g.mainNet) ? '<span class="tp-dim ' + signClass(g.mainNet) + '">主力 ' + fmtMoney(g.mainNet) + '</span>' : '');
        } else {
            r2.innerHTML = '<span>最高 ' + g.maxLbc + ' 板</span>' +
                '<span>封单 ' + fmtMoney(g.fund) + '</span>' +
                (g.hasSector ? '<span class="' + signClass(g.chg) + '">板块 ' + fmtPct(g.chg) + '</span>' : '') +
                '<span class="tp-dim">强度 ' + g.avgScore + '</span>';
        }
        card.appendChild(r2);

        var r3 = el('div', 'tp-row3');
        var preview = g.stocks.slice(0, 3).map(function (s) {
            if (state.mode === 'limit') {
                var sc = strengthScore(s);
                return s.name + '<i class="tp-tag ' + strengthClass(sc) + '">' + strengthTag(sc) + '</i>';
            }
            return s.name;
        }).join('　');
        r3.innerHTML = (state.mode === 'money' ? '净买前三：' : '领涨：') + preview;
        card.appendChild(r3);

        var detail = el('div', 'tp-detail');
        detail.style.display = state.expanded[g.name] ? 'block' : 'none';
        if (state.expanded[g.name]) detail.appendChild(buildDetailTable(g));
        card.appendChild(detail);

        card.onclick = function () {
            state.expanded[g.name] = !state.expanded[g.name];
            detail.style.display = state.expanded[g.name] ? 'block' : 'none';
            if (state.expanded[g.name] && !detail.firstChild) {
                detail.appendChild(buildDetailTable(g));
            }
        };
        return card;
    }

    function buildDetailTable(g) {
        var t = el('table', 'tp-table');
        var thead = state.mode === 'money'
            ? '<tr><th>代码</th><th>名称</th><th>净额</th><th>涨幅</th></tr>'
            : '<tr><th>代码</th><th>名称</th><th>连板</th><th>封单</th><th>强度</th></tr>';
        var rows = '';
        g.stocks.forEach(function (s) {
            if (state.mode === 'money') {
                rows += '<tr><td>' + s.code + '</td><td>' + s.name + '</td>' +
                    '<td class="' + signClass(s.net) + '">' + fmtMoney(s.net) + '</td>' +
                    '<td class="' + signClass(s.chg) + '">' + fmtPct(s.chg) + '</td></tr>';
            } else {
                var sc = strengthScore(s);
                rows += '<tr><td>' + s.code + '</td><td>' + s.name + '</td>' +
                    '<td>' + (s.lbc > 1 ? s.lbc + '板' : '首板') + '</td>' +
                    '<td>' + fmtMoney(s.fund) + '</td>' +
                    '<td><i class="tp-tag ' + strengthClass(sc) + '">' + strengthTag(sc) + '</i></td></tr>';
            }
        });
        t.innerHTML = '<thead>' + thead + '</thead><tbody>' + rows + '</tbody>';
        return t;
    }

    /* ---------- 数据加载 ---------- */
    function currentDate() {
        var d = (typeof window.tt === 'string' && window.tt) ? window.tt : '';
        if (!d) {
            var n = new Date();
            d = n.getFullYear() + '-' + pad(n.getMonth() + 1) + '-' + pad(n.getDate());
        }
        return d;
    }

    function load(root, force) {
        var dateStr = currentDate();
        state.date = dateStr;
        state.loading = true;
        state.error = '';
        renderBody(root);

        var snapKey = LS_SNAP + dateStr;
        var snap = (!force) ? readJSON(snapKey, null) : null;

        var metaP = loadConceptMeta().catch(function () {
            return { map: {}, chg: {}, net: {}, rev: {}, ind: {} };
        });

        Promise.all([metaP, snap ? Promise.resolve(null) : fetchLhb(dateStr).catch(function () { return null; }),
                     snap ? Promise.resolve(null) : fetchZT(dateStr).catch(function () { return null; })])
            .then(function (res) {
                var meta = res[0];
                state.metaOk = !!(meta && meta.map && Object.keys(meta.map).length);
                var lhb = snap ? snap.lhb : res[1];
                var zt = snap ? snap.zt : res[2];
                if (!lhb || !lhb.length) throw new Error('龙虎榜数据为空（当日可能尚未发布榜单，非交易日请切换日期）');

                var metaSet = meta.map || {};
                var codes = [];
                var seen = {};
                lhb.forEach(function (s) { if (!seen[s.code]) { seen[s.code] = 1; codes.push(s.code); } });
                (zt || []).forEach(function (s) { if (!seen[s.code]) { seen[s.code] = 1; codes.push(s.code); } });

                /* 已有缓存的概念先算，只补拉缺的 */
                var todo = codes.filter(function (c) { return !stockMap[c]; });
                var prog = root.querySelector('#tpSummary');
                if (todo.length && prog) {
                    prog.innerHTML = '<span class="tp-hint">正在补齐 ' + todo.length +
                        ' 只个股的概念归属…（首次较慢，之后走缓存）</span>';
                }

                return eachLimit(todo, 6, function (c) {
                    return loadStockConcepts(c, meta);
                }).then(function () {
                    flushStockMap();
                    var conceptsOf = function (code) { return stockMap[code] || []; };
                    state.money = aggregateMoney(lhb, conceptsOf, meta);
                    state.limit = aggregateLimit(zt || [], conceptsOf, meta);
                    state.updatedAt = nowTime();
                    state.loading = false;

                    if (!snap) {
                        writeJSON(snapKey, { lhb: lhb, zt: zt || [] });
                        pruneSnaps();
                    }
                    renderBody(root);
                });
            })
            .catch(function (e) {
                state.loading = false;
                state.error = '加载失败：' + (e && e.message ? e.message : '网络异常') + '（点击右上角刷新重试）';
                renderBody(root);
            });
    }

    function nowTime() {
        var d = new Date();
        return pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    function pruneSnaps() {
        try {
            var keys = [];
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf(LS_SNAP) === 0) keys.push(k);
            }
            keys.sort();
            while (keys.length > SNAP_KEEP) {
                var old = keys.shift();
                localStorage.removeItem(old);
            }
        } catch (e) {}
    }

    /* ---------- 导出 / 导入 ---------- */
    function exportData() {
        var out = { app: 'youzi-ios', version: 1, exportedAt: new Date().toISOString(), stockMap: stockMap, snaps: {} };
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf(LS_SNAP) === 0) out.snaps[k] = readJSON(k, null);
            }
        } catch (e) {}
        var text = JSON.stringify(out);
        var fname = 'youzi-data-' + todayKey() + '.json';

        /* 优先用系统分享面板，可直接存到「文件」或发给微信 */
        try {
            if (navigator.share && window.File) {
                var f = new File([text], fname, { type: 'application/json' });
                var nav = navigator;
                if (nav.canShare && nav.canShare({ files: [f] })) {
                    nav.share({ files: [f], title: '游资动向数据备份' }).catch(function () { download(text, fname); });
                    return;
                }
            }
        } catch (e) {}
        download(text, fname);
    }

    function download(text, fname) {
        try {
            var blob = new Blob([text], { type: 'application/json' });
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url;
            a.download = fname;
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            setTimeout(function () {
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            }, 1500);
        } catch (e) { toast('导出失败：' + e.message, 'err'); }
    }

    function importData() {
        var input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/json,.json';
        input.onchange = function () {
            var f = input.files && input.files[0];
            if (!f) return;
            var fr = new FileReader();
            fr.onload = function () {
                try {
                    var obj = JSON.parse(fr.result);
                    if (!obj || obj.app !== 'youzi-ios') { toast('不是本应用导出的数据文件', 'err'); return; }
                    if (obj.stockMap) { stockMap = obj.stockMap; writeJSON(LS_MAP, stockMap); }
                    if (obj.snaps) {
                        Object.keys(obj.snaps).forEach(function (k) {
                            if (obj.snaps[k]) writeJSON(k, obj.snaps[k]);
                        });
                    }
                    toast('导入完成，重新加载中…');
                    var panel = document.getElementById('题材');
                    if (panel) window.__renderTopicPage(panel);
                } catch (e) { toast('导入失败：' + e.message, 'err'); }
            };
            fr.readAsText(f);
        };
        input.click();
    }

    /* ---------- 对外入口 ---------- */
    window.__renderTopicPage = function (container) {
        if (!container) return;
        renderShell(container);
        if (state.mode === 'rotation' || state.mode === 'hot' || state.mode === 'ladder') switchMode(container, state.mode);
        else load(container, false);
    };

    /* ---------- 页内提示 / 确认（WKWebView 不弹原生 alert/confirm，必须自绘） ---------- */
    var toastTimer = null;
    function toast(msg, type) {
        var t = document.getElementById('yzToast');
        if (!t) { t = document.createElement('div'); t.id = 'yzToast'; t.className = 'yz-toast'; document.body.appendChild(t); }
        t.textContent = msg;
        t.className = 'yz-toast show' + (type ? ' ' + type : '');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.className = 'yz-toast'; }, 2400);
    }
    function confirmBox(msg, okText, cancelText) {
        return new Promise(function (resolve) {
            var mask = document.createElement('div');
            mask.className = 'yz-mask';
            var box = document.createElement('div');
            box.className = 'yz-modal';
            var m = document.createElement('div'); m.className = 'yz-modal-msg'; m.textContent = msg;
            var btns = document.createElement('div'); btns.className = 'yz-modal-btns';
            var no = document.createElement('div'); no.className = 'yz-modal-btn'; no.textContent = cancelText || '取消';
            var ok = document.createElement('div'); ok.className = 'yz-modal-btn ok'; ok.textContent = okText || '确定';
            function close(v) { if (mask.parentNode) mask.parentNode.removeChild(mask); resolve(v); }
            no.onclick = function () { close(false); };
            ok.onclick = function () { close(true); };
            mask.onclick = function (e) { if (e.target === mask) close(false); };
            btns.appendChild(no); btns.appendChild(ok);
            box.appendChild(m); box.appendChild(btns);
            mask.appendChild(box);
            document.body.appendChild(mask);
        });
    }

    /* 供其他模块复用 */
    /* 东财系接口多数不给 CORS 头，浏览器 fetch 会被拦；一律走 JSONP（cb 回调） */
    function jsonp(url, ms) {
        ms = ms || 12000;
        return new Promise(function (resolve, reject) {
            if (typeof window.jsonpEM === 'function') {
                window.jsonpEM(url, function (data, err) {
                    if (err || !data) reject(new Error(err && err.message === 'timeout' ? '请求超时' : '接口无响应'));
                    else resolve(data);
                }, ms);
                return;
            }
            var cbName = '__yzjp_' + Math.random().toString(36).slice(2, 10);
            var s = document.createElement('script');
            var done = false;
            var timer = setTimeout(function () { finish(new Error('请求超时')); }, ms);
            function finish(err, data) {
                if (done) return; done = true;
                clearTimeout(timer);
                try { delete window[cbName]; } catch (e) { window[cbName] = undefined; }
                if (s.parentNode) s.parentNode.removeChild(s);
                if (err) reject(err); else resolve(data);
            }
            window[cbName] = function (data) { finish(null, data); };
            s.onerror = function () { finish(new Error('接口无响应')); };
            s.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'cb=' + cbName;
            document.head.appendChild(s);
        });
    }

    window.__YZ_TOPIC__ = {
        toast: toast,
        jsonp: jsonp,
        confirm: confirmBox,
        strengthScore: strengthScore,
        strengthTag: strengthTag,
        strengthClass: strengthClass,
        fetchZT: fetchZT,
        fetchLhb: fetchLhb,
        loadConceptMeta: loadConceptMeta,
        loadStockConcepts: loadStockConcepts,
        fetchJSON: fetchJSON,
        eachLimit: eachLimit,
        readJSON: readJSON,
        writeJSON: writeJSON,
        fmtMoney: fmtMoney,
        fmtPct: fmtPct,
        signClass: signClass,
        marketOf: marketOf,
        todayKey: todayKey,
        pad: pad,
        isNoise: isNoise,
        currentDate: currentDate,
        LS_SNAP: LS_SNAP
    };
})();
