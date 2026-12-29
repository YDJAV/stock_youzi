/* ============================================================
   游资动向 · 同花顺官方金融数据API 调用层
   Key 只存本机 localStorage（yz_ths_key），不入仓库、不入备份
   官网 https://fuyao.aicubes.cn  · 文档 /docs/api-reference/overview/
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    var BASE = 'https://fuyao.aicubes.cn';
    var LS_KEY = 'yz_ths_key';
    var LS_BOARDS = 'yz_ths_boards_v1';

    function key() { return String((T && T.readJSON(LS_KEY, '')) || '').trim(); }
    function has() { return !!key(); }

    function get(path, ms, retry) {
        ms = ms || 15000; if (retry == null) retry = 1;
        if (!has()) return Promise.reject(new Error('未配置数据源Key'));
        var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
        var timer = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) {} } }, ms);
        return fetch(BASE + path, { cache: 'no-store', credentials: 'omit', headers: { 'X-api-key': key() }, signal: ctl ? ctl.signal : undefined })
            .then(function (r) {
                clearTimeout(timer);
                if (r.status === 429) throw new Error('接口限流（HTTP 429），稍后重试');
                if (r.status === 401 || r.status === 403) throw new Error('Key 无效或无权限（HTTP ' + r.status + '），到「我的」重新粘贴');
                if (r.status >= 500) throw new Error('官方服务异常（HTTP ' + r.status + '）');
                if (!r.ok) throw new Error('请求失败（HTTP ' + r.status + '）');
                return r.json().catch(function () { throw new Error('返回内容不是JSON（可能被网络劫持/代理拦截）'); });
            })
            .then(function (j) {
                if (!j || j.code !== 0) throw new Error((j && j.message) || ('接口错误 ' + (j && j.code)));
                return j.data;
            })
            .catch(function (e) {
                clearTimeout(timer);
                if (retry > 0) {
                    var wait = /429|限流/.test((e && e.message) || '') ? 1600 : 800;
                    return new Promise(function (r) { setTimeout(r, wait); }).then(function () { return get(path, ms, retry - 1); });
                }
                var m = (e && e.message) || String(e);
                if (e && e.name === 'AbortError') m = '请求超时（' + Math.round(ms / 1000) + '秒），网络慢或被拦截';
                else if (/Failed to fetch|NetworkError|Load failed/i.test(m)) m = '网络不可达（Failed to fetch）：检查手机网络/是否被拦截';
                throw new Error(m);
            });
    }

    /* 6位代码 → thscode */
    function toThs(code) {
        code = String(code).replace(/\D/g, '');
        if (/^(60|68|9)/.test(code)) return code + '.SH';
        if (/^(00|30|20)/.test(code)) return code + '.SZ';
        if (/^(4|8)/.test(code)) return code + '.BJ';
        return code + '.SH';
    }

    /* 批量快照：{code: {price, pct, open, high, low, prev, volume, turnover}} */
    function snapshots(codes) {
        var out = {};
        if (!codes || !codes.length || !has()) return Promise.resolve(out);
        var thscodes = codes.map(toThs);
        var chunks = [];
        for (var i = 0; i < thscodes.length; i += 50) chunks.push(thscodes.slice(i, i + 50));
        return T.eachLimit(chunks, 3, function (chunk) {
            return get('/api/a-share/prices/snapshot?thscodes=' + encodeURIComponent(chunk.join(',')), 15000)
                .then(function (d) {
                    (d.item || []).forEach(function (x) {
                        out[String(x.ticker)] = {
                            price: x.last_price, pct: x.price_change_ratio_pct,
                            open: x.open_price, high: x.high_price, low: x.low_price, prev: x.prev_price,
                            volume: x.volume, turnover: x.turnover
                        };
                    });
                }).catch(function () {});
        }).then(function () { return out; });
    }

    /* 概念 + 行业全量清单（搜索自选题材用），失败回退旧缓存 */
    function boards(force) {
        var c = T.readJSON(LS_BOARDS, null);
        if (!force && c && c.date === T.todayKey() && c.list && c.list.length) return Promise.resolve(c.list);
        if (!has()) return Promise.resolve((c && c.list) || []);
        return Promise.all([
            get('/api/a-share-index/catalog/ths-index-list?tag=cn_concept'),
            get('/api/a-share-index/catalog/ths-index-list?tag=industry')
        ]).then(function (r) {
            var list = [];
            (r[0].item || []).forEach(function (x) { list.push({ code: x.thscode, name: x.name, kind: 'concept', src: 'ths' }); });
            (r[1].item || []).forEach(function (x) { list.push({ code: x.thscode, name: x.name, kind: 'industry', src: 'ths' }); });
            T.writeJSON(LS_BOARDS, { date: T.todayKey(), list: list });
            return list;
        }).catch(function (e) {
            if (c && c.list && c.list.length) return c.list;
            throw e;
        });
    }

    function msToDate(ms) { return new Date(Number(ms) + 8 * 3600000).toISOString().slice(0, 10); }

    window.__YZ_THS__ = {
        key: key, has: has, get: get, toThs: toThs,
        snapshots: snapshots, boards: boards, msToDate: msToDate, BASE: BASE
    };
})();
