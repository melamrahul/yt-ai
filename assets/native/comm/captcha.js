(function () {
    'use strict';

    var TURNSTILE_SITE_KEY = '0x4AAAAAAGGfePks0FnUxoL3'; // Keep your key
    var turnstileWidgetId = null;
    var turnstileToken = '';
    var pendingAction = null;
    var isRendering = false;
    var isAdBlockActive = false;
    var isCountingDown = false;

    // --- 1. AdBlock Detection ---
    function detectAdBlock(cb) {
        let n = 2, done = false;
        function result(b) {
            if (done) return;
            if (b) { done = true; cb(true); }
            else if (--n === 0) { done = true; cb(false); }
        }
        const img = new Image();
        img.onload = () => result(img.width < 2);
        img.onerror = () => result(true);
        img.src = 'https://googleads.g.doubleclick.net/favicon.ico?' + Date.now();
        
        fetch('https://pagead2.googlesyndication.com/pagead/show_ads.js', {
            method: 'HEAD', mode: 'no-cors', cache: 'no-store', credentials: 'omit'
        }).then(() => result(false), () => result(true));
        setTimeout(() => { if (!done) { done = true; cb(false); } }, 3000);
    }

    function setBtnEnabled(enabled) {
        var btn = document.getElementById('btn-go');
        if (!btn) return;
        btn.disabled = !enabled;
        btn.style.opacity = enabled ? '1' : '0.5';
        btn.style.cursor = enabled ? 'pointer' : 'not-allowed';
        btn.title = enabled ? '' : 'Please complete the human verification first';
    }

    function flushPending() {
        if (!pendingAction) return;
        var fn = pendingAction;
        pendingAction = null;
        try { fn(); } catch (e) { console.error('Pending action failed:', e); }
    }

    // --- 2. Turnstile Logic ---
    function renderTurnstile() {
        if (!window.turnstile) { setTimeout(renderTurnstile, 100); return; }
        var el = document.getElementById('turnstile-container');
        if (!el || turnstileWidgetId !== null || isRendering) return;
        
        isRendering = true;
        try {
            turnstileWidgetId = window.turnstile.render(el, {
                sitekey: TURNSTILE_SITE_KEY,
                theme: 'dark',
                callback: function (token) {
                    turnstileToken = token;
                    setBtnEnabled(true);
                    flushPending();
                },
                'expired-callback': function () {
                    turnstileToken = '';
                    setBtnEnabled(false);
                },
                'error-callback': function (err) {
                    turnstileToken = '';
                    setBtnEnabled(false);
                    console.error('Turnstile error:', err);
                }
            });
        } catch (e) {
            turnstileWidgetId = null;
            console.error('Turnstile rendering failed:', e);
        } finally {
            isRendering = false;
        }
    }

    window.onTurnstileLoaded = function () { renderTurnstile(); };

    // --- 3. Fetch Interception & Delay Logic ---
    var originalFetch = window.fetch;
    window.fetch = function (input, init) {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        if (url.indexOf('/x/a') === -1) return originalFetch.call(this, input, init);

        var self = this;
        return new Promise(function (resolve, reject) {
            
            function executeFetch() {
                var updatedInit = init;
                if (updatedInit && updatedInit.method && updatedInit.method.toUpperCase() === 'POST' && updatedInit.body) {
                    try {
                        var body = JSON.parse(updatedInit.body);
                        body.turnstile_token = turnstileToken;
                        updatedInit = Object.assign({}, updatedInit, { body: JSON.stringify(body) });
                    } catch (e) {
                        console.error('Could not attach Turnstile token:', e);
                    }
                }
                
                // Trigger Ad here if you have a popunder script
                // if (!isAdBlockActive) { /* trigger popunder */ }

                originalFetch.call(self, input, updatedInit).then(function (response) {
                    setTimeout(function () {
                        turnstileToken = '';
                        setBtnEnabled(false);
                        if (turnstileWidgetId !== null && window.turnstile) {
                            try { window.turnstile.reset(turnstileWidgetId); } catch (e) {}
                        }
                    }, 100);
                    resolve(response);
                }).catch(reject);
            }

            if (isAdBlockActive) {
                // 15-second countdown for AdBlock users
                var btn = document.getElementById('btn-go');
                var originalText = btn ? btn.textContent : 'Download';
                var seconds = 15;
                isCountingDown = true;

                if (btn) {
                    btn.textContent = 'Wait ' + seconds + 's...';
                    btn.disabled = true;
                }

                var countdownInterval = setInterval(function () {
                    seconds--;
                    if (btn) btn.textContent = 'Wait ' + seconds + 's...';
                    
                    if (seconds <= 0) {
                        clearInterval(countdownInterval);
                        isCountingDown = false;
                        if (btn) {
                            btn.textContent = originalText;
                            btn.disabled = false;
                        }
                        executeFetch();
                    }
                }, 1000);

            } else {
                // Normal 5-second delay
                setTimeout(executeFetch, 5000);
            }
        });
    };

    // --- 4. Click Interceptors ---
    function interceptBtn() {
        var btn = document.getElementById('btn-go');
        if (!btn) { setTimeout(interceptBtn, 100); return; }
        btn.addEventListener('click', function (e) {
            if (turnstileToken || isCountingDown) return;
            e.stopImmediatePropagation();
            e.preventDefault();
            pendingAction = function () { btn.click(); };
        }, true);
    }

    function interceptPaste() {
        var p = document.getElementById('paste-btn');
        if (!p) { setTimeout(interceptPaste, 100); return; }
        p.addEventListener('click', function (e) {
            if (turnstileToken || isCountingDown) return;
            e.stopImmediatePropagation();
            e.preventDefault();
            try {
                if (navigator.clipboard && navigator.clipboard.readText) {
                    navigator.clipboard.readText().then(function (txt) {
                        var input = document.getElementById('yt-url');
                        if (input) { input.value = txt; input.dispatchEvent(new Event('input', { bubbles: true })); }
                        pendingAction = function () { p.click(); };
                    }).catch(function () {
                        pendingAction = function () { p.click(); };
                    });
                } else {
                    pendingAction = function () { p.click(); };
                }
            } catch (e) {
                pendingAction = function () { p.click(); };
            }
        }, true);
    }

    function interceptEnter() {
        var input = document.getElementById('yt-url');
        if (!input) { setTimeout(interceptEnter, 100); return; }
        input.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' || turnstileToken || isCountingDown) return;
            e.stopImmediatePropagation();
            e.preventDefault();
            pendingAction = function () { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); };
        }, true);
    }

    // --- 5. Boot ---
    function boot() {
        setBtnEnabled(false);
        detectAdBlock(function(blocked) {
            isAdBlockActive = blocked;
            if (blocked) {
                console.log('[Ads] AdBlock detected. Polite toll booth active.');
            }
        });
        renderTurnstile();
        interceptBtn();
        interceptPaste();
        interceptEnter();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();

})();