(function() {
    'use strict';

    document.documentElement.style.cursor = 'default';
    document.body.style.cursor = 'default';

    let currentHls = null;
    let autoPipActive = false;
    let hideTimer = null;

    function getVideo() {
        return document.getElementById('player-video');
    }

    // Pantalla completa del monitor
    function toggleMonitorFullscreen() {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(() => {});
        } else {
            if (document.exitFullscreen) {
                document.exitFullscreen().catch(() => {});
            }
        }
    }

    // Ventana flotante (PiP)
    async function togglePiP() {
        const video = getVideo();
        if (!video) return;

        try {
            if (document.pictureInPictureElement) {
                await document.exitPictureInPicture();
            } else if (document.pictureInPictureEnabled && video.readyState >= 1) {
                await video.requestPictureInPicture();
            }
        } catch (err) {
            console.warn('[PiP] Error:', err);
        }
    }

    // Auto-PiP al minimizar
    document.addEventListener('visibilitychange', async function() {
        const video = getVideo();
        if (!video || !document.pictureInPictureEnabled) return;

        if (document.hidden) {
            if (!video.paused && !video.ended && video.readyState >= 2) {
                try {
                    if (!document.pictureInPictureElement) {
                        autoPipActive = true;
                        await video.requestPictureInPicture();
                    }
                } catch (e) {}
            }
        } else {
            if (autoPipActive && document.pictureInPictureElement) {
                autoPipActive = false;
                try {
                    await document.exitPictureInPicture();
                } catch (e) {}
            }
        }
    });

    // Atajos de teclado
    window.addEventListener('keydown', function(e) {
        if (window.__xuper && window.__xuper.state && window.__xuper.state.screen === 'search') return;
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;

        if (e.key === 'f' || e.key === 'F') {
            toggleMonitorFullscreen();
            e.preventDefault();
        } else if (e.key === 'p' || e.key === 'P') {
            togglePiP();
            e.preventDefault();
        }
    }, true);

    // Doble clic en el vídeo para pantalla completa del monitor
    document.addEventListener('dblclick', function(e) {
        const video = getVideo();
        if (video && (e.target === video || e.target.closest('#detail-player') || e.target.closest('#player-stage'))) {
            toggleMonitorFullscreen();
        }
    });

    // Clic en el reproductor de detalle para ir a pantalla completa de la app
    document.addEventListener('click', function(e) {
        if (e.target.closest('#detail-player')) {
            const btnFull = document.querySelector('.detail-btn');
            if (btnFull && btnFull.textContent.includes('completa')) {
                btnFull.click();
            }
        }
    });

    // Barra de mandos del reproductor (solo visible cuando los controles del reproductor estan activos)
    function ensureToolbar() {
        if (document.getElementById('desktop-player-controls')) return;

        const playerScreen = document.getElementById('screen-player');
        if (!playerScreen) return;

        const bar = document.createElement('div');
        bar.id = 'desktop-player-controls';
        bar.className = 'desktop-player-controls';
        bar.style.cssText = `
            position: absolute;
            top: 28px;
            right: 40px;
            z-index: 99999;
            display: flex;
            align-items: center;
            gap: 12px;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            user-select: none;
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.3s ease;
        `;

        const btnStyle = `
            background: rgba(20, 20, 24, 0.88);
            color: #ffffff;
            border: 1px solid rgba(255, 255, 255, 0.25);
            padding: 8px 16px;
            border-radius: 999px;
            font-size: 14px;
            font-weight: 500;
            cursor: pointer;
            box-shadow: 0 4px 14px rgba(0,0,0,0.6);
            backdrop-filter: blur(8px);
            transition: all 0.2s ease;
            display: flex;
            align-items: center;
        `;

        // Boton Pantalla Completa
        const btnFs = document.createElement('button');
        btnFs.id = 'btn-monitor-fs';
        btnFs.innerHTML = `
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="vertical-align: middle; margin-right: 7px;">
                <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>
            </svg>
            <span id="txt-monitor-fs">Pantalla Completa (F)</span>
        `;
        btnFs.style.cssText = btnStyle;
        btnFs.addEventListener('mouseenter', () => {
            btnFs.style.background = '#e50914';
            btnFs.style.borderColor = '#e50914';
        });
        btnFs.addEventListener('mouseleave', () => {
            btnFs.style.background = 'rgba(20, 20, 24, 0.88)';
            btnFs.style.borderColor = 'rgba(255, 255, 255, 0.25)';
        });
        btnFs.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleMonitorFullscreen();
        });

        document.addEventListener('fullscreenchange', () => {
            const txt = document.getElementById('txt-monitor-fs');
            if (txt) {
                txt.textContent = document.fullscreenElement ? 'Salir de Pantalla Completa (F)' : 'Pantalla Completa (F)';
            }
        });

        // Boton Ventana Flotante
        const btnPip = document.createElement('button');
        btnPip.id = 'btn-pip-popup';
        btnPip.innerHTML = `
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="vertical-align: middle; margin-right: 7px;">
                <rect x="2" y="3" width="20" height="14" rx="2" stroke="currentColor"/>
                <rect x="11" y="9" width="9" height="7" rx="1" fill="currentColor" fill-opacity="0.4" stroke="currentColor"/>
            </svg>
            <span>Ventana Flotante (P)</span>
        `;
        btnPip.style.cssText = btnStyle;
        btnPip.addEventListener('mouseenter', () => {
            btnPip.style.background = '#e50914';
            btnPip.style.borderColor = '#e50914';
        });
        btnPip.addEventListener('mouseleave', () => {
            btnPip.style.background = 'rgba(20, 20, 24, 0.88)';
            btnPip.style.borderColor = 'rgba(255, 255, 255, 0.25)';
        });
        btnPip.addEventListener('click', (e) => {
            e.stopPropagation();
            togglePiP();
        });

        bar.appendChild(btnFs);
        bar.appendChild(btnPip);
        playerScreen.appendChild(bar);

        // Mostrar controles cuando el raton se mueve dentro del reproductor o se interactua
        function showControls() {
            if (!playerScreen.classList.contains('is-active')) return;
            bar.style.opacity = '1';
            bar.style.pointerEvents = 'auto';

            if (hideTimer) clearTimeout(hideTimer);
            hideTimer = setTimeout(() => {
                const video = getVideo();
                // Ocultar si el video esta reproduciendose
                if (video && !video.paused) {
                    bar.style.opacity = '0';
                    bar.style.pointerEvents = 'none';
                }
            }, 3500);
        }

        playerScreen.addEventListener('mousemove', showControls);
        playerScreen.addEventListener('click', showControls);
        window.addEventListener('keydown', showControls);

        // Ocultar si salimos del reproductor
        const observer = new MutationObserver(() => {
            if (!playerScreen.classList.contains('is-active')) {
                bar.style.opacity = '0';
                bar.style.pointerEvents = 'none';
            }
        });
        observer.observe(playerScreen, { attributes: true, attributeFilter: ['class'] });
    }

    // Auto-skip bienvenida
    function checkSkipWelcome() {
        if (window.__xuper && typeof window.__xuper.skipWelcome === 'function') {
            if (window.__xuper.state && window.__xuper.state.screen === 'welcome') {
                window.__xuper.skipWelcome();
            }
        }
    }
    setTimeout(checkSkipWelcome, 1600);
    window.addEventListener('click', checkSkipWelcome, { once: true });
    window.addEventListener('keydown', checkSkipWelcome, { once: true });

    // Intercepcion HLS
    function setupHls(video, url) {
        if (currentHls) {
            currentHls.destroy();
            currentHls = null;
        }

        if (!url || typeof url !== 'string') return false;

        const isHls = url.includes('.m3u8') || url.includes('/live/');

        if (isHls && window.Hls && Hls.isSupported()) {
            console.log('[desktop-player] Reproduciendo con Hls.js:', url);
            const hls = new Hls({
                enableWorker: true,
                lowLatencyMode: true,
                backBufferLength: 90,
                maxBufferLength: 30
            });

            hls.loadSource(url);
            hls.attachMedia(video);

            hls.on(Hls.Events.MANIFEST_PARSED, function() {
                const p = video.play();
                if (p && p.catch) p.catch(() => {});
            });

            hls.on(Hls.Events.ERROR, function(event, data) {
                if (data.fatal) {
                    switch (data.type) {
                        case Hls.ErrorTypes.NETWORK_ERROR:
                            hls.startLoad();
                            break;
                        case Hls.ErrorTypes.MEDIA_ERROR:
                            hls.recoverMediaError();
                            break;
                        default:
                            hls.destroy();
                            break;
                    }
                }
            });

            currentHls = hls;
            return true;
        }

        return false;
    }

    const proto = HTMLMediaElement.prototype;
    const originalDesc = Object.getOwnPropertyDescriptor(proto, 'src') ||
                         Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, 'src');

    if (originalDesc && originalDesc.set) {
        Object.defineProperty(proto, 'src', {
            get: function() {
                return originalDesc.get.call(this);
            },
            set: function(val) {
                if (this.id === 'player-video' && setupHls(this, val)) {
                    // Handled by Hls.js
                } else {
                    originalDesc.set.call(this, val);
                }
            },
            configurable: true
        });
    }

    if (document.readyState === 'loading') {
        window.addEventListener('DOMContentLoaded', ensureToolbar);
    } else {
        ensureToolbar();
    }
})();
