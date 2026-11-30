(function () {
    'use strict';

    var TURNSTILE_SITE_KEY = '0x4AAAAAAGGfePks0FnUxoL3'; // Keep your key
    var turnstileWidgetId = null;
    var turnstileToken = '';
    var pendingAction = null;
    var isRendering = false;
    var isAdBlockActive = false;
    var isCountingDown = false;
    var adBlockTracked = false; // Prevent duplicate tracking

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

    // --- 3. The AdBlock Notice UI ---
    function showAdBlockNotice(onProceed) {
        var existing = document.getElementById('adblock-notice-modal');
        if (existing) existing.remove();

        // Track the event in Matomo
        if (window._paq) {
            window._paq.push(['trackEvent', 'Monetization', 'AdBlockDetected', 'ModalShown']);
        }

        var modal = document.createElement('div');
        modal.id = 'adblock-notice-modal';
        modal.style = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.85);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;';
        
        modal.innerHTML = `
            <div style="background:#1a1a1a;border:1px solid #333;color:#fff;padding:25px;border-radius:12px;width:100%;max-width:400px;text-align:center;">
                <h3 style="margin-top:0;color:#ffca28;">AdBlocker Detected 🛑</h3>
                <p style="font-size:14px;color:#aaa;line-height:1.5;margin-bottom:20px;">
                    We rely on ads to keep this service free. You can continue with your download, but we will have to process it slower to save server costs. <br><br><b>Disable your AdBlocker for this site</b> to avoid queue & get fast processing.
                </p>
                <div style="display:flex;flex-direction:column;gap:10px;">
                    <button id="adblock-wait-btn" style="background:#333;color:#fff;padding:12px;border:1px solid #555;border-radius:6px;font-size:14px;font-weight:bold;cursor:pointer;">
                        Continue (Wait in 30s Queue)
                    </button>
                    <button id="adblock-close-btn" style="background:none;color:#888;border:none;font-size:12px;cursor:pointer;padding:10px;">
                        Cancel
                    </button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);

        // Handle Cancel
        document.getElementById('adblock-close-btn').addEventListener('click', function() {
            if (window._paq) {
                window._paq.push(['trackEvent', 'Monetization', 'AdBlockDetected', 'Cancelled']);
            }
            modal.remove();
            isCountingDown = false;
        });

        // Handle Wait
        document.getElementById('adblock-wait-btn').addEventListener('click', function() {
            if (window._paq) {
                window._paq.push(['trackEvent', 'Monetization', 'AdBlockDetected', 'ProceededWithDelay']);
            }
            modal.remove();
            onProceed();
        });
    }

    // --- 4. Fetch Interception & Delay Logic ---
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

            function startCountdown() {
                var btn = document.getElementById('btn-go');
                var originalText = btn ? btn.textContent : 'Download';
                var seconds = 30;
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
            }

            if (isAdBlockActive) {
                // Show modal explaining the delay
                showAdBlockNotice(function() {
                    startCountdown();
                });
            } else {
                // Normal 5-second delay
                setTimeout(executeFetch, 8000);
            }
        });
    };

    // --- 5. Click Interceptors ---
    function interceptBtn() {
        var btn = document.getElementById('btn-go');
        if (!btn) { setTimeout(interceptBtn, 100); return; }
        btn.addEventListener('click', function (e) {
            if (turnstileToken || isCountingDown || document.getElementById('adblock-notice-modal')) return;
            e.stopImmediatePropagation();
            e.preventDefault();
            pendingAction = function () { btn.click(); };
        }, true);
    }

    function interceptPaste() {
        var p = document.getElementById('paste-btn');
        if (!p) { setTimeout(interceptPaste, 100); return; }
        p.addEventListener('click', function (e) {
            if (turnstileToken || isCountingDown || document.getElementById('adblock-notice-modal')) return;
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
            if (e.key !== 'Enter' || turnstileToken || isCountingDown || document.getElementById('adblock-notice-modal')) return;
            e.stopImmediatePropagation();
            e.preventDefault();
            pendingAction = function () { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); };
        }, true);
    }

    // --- 6. Boot ---
    function boot() {
        setBtnEnabled(false);
        detectAdBlock(function(blocked) {
            isAdBlockActive = blocked;
            if (blocked && !adBlockTracked) {
                adBlockTracked = true;
                console.log('[Ads] AdBlock detected. Polite toll booth active.');
                // Track initial detection on page load (only once)
                if (window._paq) {
                    window._paq.push(['trackEvent', 'Monetization', 'AdBlockDetected', 'PageLoad']);
                }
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