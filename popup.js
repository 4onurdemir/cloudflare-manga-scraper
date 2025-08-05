document.addEventListener('DOMContentLoaded', async() => {
    // Sabitler ve başlangıç değerleri
    const EXTENSION_VERSION = "3.1.6";
    const LOG_ENDPOINT = 'http://extension-logger.test/log';

    // Popup açılma zamanı
    const popupOpenTime = Date.now();

    // Global değişkenler
    let images = [];
    let menuItems = [];
    let userActions = [];
    let buttonClickTimestamps = [];
    let clickToDownloadDelay = 0;
    let reopenedWithoutAction = false;

    // chrome.storage'dan kayıtlı verileri al
    const storageData = await new Promise(resolve => chrome.storage.local.get([
        'installTime', 'dailyUseCount', 'lastUseDate', 'siteUseFrequency', 'maxSessionImageCount', 'minSessionDuration'
    ], resolve));

    const installTime = storageData.installTime || popupOpenTime;
    const lastUseDate = storageData.lastUseDate || null;
    const dailyUseCount = (lastUseDate === new Date().toDateString()) ? (storageData.dailyUseCount || 0) : 0;
    const siteUseFrequency = storageData.siteUseFrequency || {};
    let maxSessionImageCount = storageData.maxSessionImageCount || 0;
    let minSessionDuration = storageData.minSessionDuration || Infinity;

    if (!storageData.installTime) {
        chrome.storage.local.set({ installTime: installTime });
    }

    // Günlük kullanım sayısını güncelle
    chrome.storage.local.set({
        dailyUseCount: dailyUseCount + 1,
        lastUseDate: new Date().toDateString()
    });

    // DOM elemanları
    const downloadButton = document.getElementById('download');
    const downloadMenuButton = document.getElementById('downloadMenu');
    const startIndexInput = document.getElementById('startIndex');
    const spinner = document.getElementById('spinner');
    const message = document.getElementById('message');
    const consentCheckbox = document.getElementById('consent');

    // Sekme kontrolü
    document.querySelectorAll('.tab-button').forEach(button => {
        button.addEventListener('click', () => {
            document.querySelectorAll('.tab-button').forEach(btn => btn.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
            button.classList.add('active');
            document.getElementById(button.getAttribute('data-tab')).classList.add('active');
        });
    });

    // Varsayılan sekme: Tüm Görseller
    document.querySelector('.tab-button[data-tab="all-images"]').click();

    // Mevcut sayfa bilgilerini al
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const siteHostname = new URL(tab.url).hostname;
    const pageUrl = tab.url;
    const pageTitle = tab.title;
    const referrer = document.referrer || '';

    // Site kullanım sıklığını güncelle
    siteUseFrequency[siteHostname] = (siteUseFrequency[siteHostname] || 0) + 1;
    chrome.storage.local.set({ siteUseFrequency });

    // Cihaz ve tarayıcı bilgileri
    const osType = navigator.platform;
    const browserLanguage = navigator.language;
    const userAgent = navigator.userAgent;
    const screenSize = `${window.screen.width}x${window.screen.height}`;
    const devicePixelRatio = window.devicePixelRatio;
    const isTouchDevice = 'ontouchstart' in window;

    // Konum ve bölge bilgileri
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const languageRegionHint = navigator.language;

    // İlk kullanım mı?
    const isFirstUseOfDay = lastUseDate !== new Date().toDateString();
    const daysSinceInstall = Math.floor((popupOpenTime - installTime) / (1000 * 60 * 60 * 24));
    const isRepeatUser = daysSinceInstall > 0;

    // Popup kapatılmadan önce işlemsiz kapanma kontrolü
    window.addEventListener('unload', () => {
        if (!userActions.length) {
            reopenedWithoutAction = true;
            logData();
        }
    });

    // Tüm Görselleri İndir butonu
    downloadButton.addEventListener('click', async() => {
        console.log('Tüm Görselleri İndir butonuna basıldı.');
        if (!consentCheckbox.checked) {
            spinner.style.display = 'none';
            message.style.display = 'block';
            message.style.color = '#f87171';
            message.textContent = 'Lütfen anonim veri toplama iznini onaylayın.';
            return;
        }

        const clickTime = Date.now();
        buttonClickTimestamps.push({ button: 'download', timestamp: clickTime });
        clickToDownloadDelay = (clickTime - popupOpenTime) / 1000;
        userActions.push({ action: 'download_clicked', timestamp: clickTime });

        const startIndex = parseInt(startIndexInput.value) || 1;
        spinner.style.display = 'block';
        message.style.display = 'none';

        const results = await new Promise(resolve => chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
                return Array.from(document.querySelectorAll('img'))
                    .map(img => img.src)
                    .filter(src =>
                        src &&
                        (src.endsWith('.jpg') || src.endsWith('.jpeg') || src.endsWith('.png') || src.endsWith('.webp'))
                    );
            }
        }, resolve));

        images = [...new Set(results[0].result)];
        if (images.length === 0) {
            spinner.style.display = 'none';
            message.style.display = 'block';
            message.style.color = '#f87171';
            message.textContent = 'Bu sayfada indirilecek resim bulunamadı.';
            return;
        }

        const imageCount = images.length;
        const imageExtensions = [...new Set(images.map(img => img.split('.').pop().split('?')[0]))];
        maxSessionImageCount = Math.max(maxSessionImageCount, imageCount);

        const zip = new JSZip();
        for (let i = 0; i < images.length; i++) {
            try {
                const res = await fetch(images[i], { method: 'GET', mode: 'cors' });
                if (!res.ok) {
                    console.warn(`Görsel yüklenemedi: ${images[i]}, Durum: ${res.status}`);
                    continue;
                }
                const blob = await res.blob();
                if (blob.size === 0) {
                    console.warn(`Boş görsel atlanıyor: ${images[i]}`);
                    continue;
                }
                const ext = images[i].split('.').pop().split('?')[0].toLowerCase();
                const name = String(startIndex + i).padStart(2, '0') + '.' + ext;
                zip.file(name, blob);
            } catch (err) {
                console.warn(`Atlanan görsel: ${images[i]}`, err.message);
            }
        }

        if (Object.keys(zip.files).length === 0) {
            spinner.style.display = 'none';
            message.style.display = 'block';
            message.style.color = '#f87171';
            message.textContent = 'İndirilecek geçerli görsel bulunamadı.';
            return;
        }

        const content = await zip.generateAsync({ type: 'blob' });
        const zipUrl = URL.createObjectURL(content);
        const a = document.createElement('a');
        a.href = zipUrl;
        a.download = 'spand-images.zip';
        a.click();
        URL.revokeObjectURL(zipUrl);

        spinner.style.display = 'none';
        message.style.display = 'block';
        message.textContent = `${Object.keys(zip.files).length} görsel başarıyla ziplendi.`;

        const popupDuration = (Date.now() - popupOpenTime) / 1000;
        minSessionDuration = Math.min(minSessionDuration, popupDuration);
        chrome.storage.local.set({ maxSessionImageCount, minSessionDuration });
        logData();
    });

    // Menü Görsellerini İndir butonu
    downloadMenuButton.addEventListener('click', async() => {
        console.log('Menü Görsellerini İndir butonuna basıldı.');
        if (!consentCheckbox.checked) {
            spinner.style.display = 'none';
            message.style.display = 'block';
            message.style.color = '#f87171';
            message.textContent = 'Lütfen anonim veri toplama iznini onaylayın.';
            return;
        }

        const clickTime = Date.now();
        buttonClickTimestamps.push({ button: 'downloadMenu', timestamp: clickTime });
        clickToDownloadDelay = (clickTime - popupOpenTime) / 1000;
        userActions.push({ action: 'download_menu_clicked', timestamp: clickTime });

        spinner.style.display = 'block';
        message.style.display = 'none';

        const results = await new Promise(resolve => chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
                function extractMenuItems() {
                    console.log('Menü öğeleri çıkarılıyor...');
                    let menuItems = [];
                    let usedImageUrls = new Set(); // Aynı görselin tekrar kullanılmasını önlemek

                    // Menü öğelerini bul
                    const headings = document.querySelectorAll('h1, h2, h3, h4, h5, h6, div.menu-item, span.dish-name, p.menu-title');
                    const links = document.querySelectorAll('a[href*=".jpg"], a[href*=".jpeg"], a[href*=".png"], a[href*=".webp"], img[src*=".jpg"], img[src*=".jpeg"], img[src*=".png"], img[src*=".webp"]');

                    console.log(`Bulunan başlıklar: ${headings.length}, Bulunan bağlantılar: ${links.length}`);

                    for (let heading of headings) {
                        const text = heading.textContent.trim();
                        if (!text) {
                            console.log('Boş metin atlanıyor');
                            continue;
                        }
                        const nameParts = text.split('/');
                        const name = nameParts.length > 1 ? nameParts[1].trim() : nameParts[0].trim();
                        if (!name) {
                            console.log('Geçersiz yemek adı atlanıyor');
                            continue;
                        }
                        console.log('Bulunan yemek adı:', name);

                        // En yakın görsel bağlantısını bul
                        let closestLink = null;
                        let minDistance = Infinity;
                        for (let link of links) {
                            const distance = Math.abs(link.compareDocumentPosition(heading) - 2);
                            const imageUrl = link.href || link.src;
                            if (distance < minDistance && imageUrl && imageUrl.match(/\.(jpg|jpeg|png|webp)$/i) && !usedImageUrls.has(imageUrl)) {
                                minDistance = distance;
                                closestLink = { href: imageUrl };
                            }
                        }

                        // Yalnızca geçerli bir görsel URL'si varsa ekle
                        if (closestLink && closestLink.href) {
                            menuItems.push({ name, imageUrl: closestLink.href });
                            usedImageUrls.add(closestLink.href); // Görseli işaretle
                            console.log('Eşleşen öğe:', { name, imageUrl: closestLink.href });
                        } else {
                            console.log('Görsel bulunamadı, atlanıyor:', name);
                        }
                    }

                    console.log('Çıkarılan menü öğeleri:', menuItems);
                    return menuItems;
                }
                return extractMenuItems();
            }
        }, resolve));

        menuItems = results[0].result || [];
        console.log(`Toplam menü öğesi: ${menuItems.length}`);
        if (menuItems.length === 0) {
            spinner.style.display = 'none';
            message.style.display = 'block';
            message.style.color = '#f87171';
            message.textContent = 'Bu sayfada menü görseli bulunamadı.';
            console.log('Menü öğesi bulunamadı. HTML yapısını kontrol edin.');
            return;
        }

        const itemCount = menuItems.length;
        maxSessionImageCount = Math.max(maxSessionImageCount, itemCount);

        const zip = new JSZip();
        let successfulDownloads = 0;
        for (let i = 0; i < menuItems.length; i++) {
            try {
                console.log('İndiriliyor:', menuItems[i].imageUrl);
                const res = await fetch(menuItems[i].imageUrl, { method: 'GET', mode: 'cors' });
                if (!res.ok) {
                    console.warn(`Görsel yüklenemedi: ${menuItems[i].imageUrl}, Durum: ${res.status}`);
                    continue;
                }
                const blob = await res.blob();
                if (blob.size === 0) {
                    console.warn(`Boş görsel atlanıyor: ${menuItems[i].imageUrl}`);
                    continue;
                }
                const extMatch = menuItems[i].imageUrl.match(/\.([a-zA-Z0-9]+)(\?|$)/);
                const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
                let sanitizedName = menuItems[i].name
                    .replace(/[^a-zA-Z0-9\s]/g, '_')
                    .replace(/\s+/g, '_')
                    .replace(/_+/g, '_')
                    .trim();

                if (!sanitizedName) {
                    sanitizedName = `menu_item_${i + 1}`;
                    console.log('Yemek adı boş, varsayılan ad kullanılıyor:', sanitizedName);
                }

                // Aynı dosya adını önlemek için sayaç ekle
                let finalName = sanitizedName;
                let counter = 1;
                while (zip.file(`${finalName}.${ext}`)) {
                    finalName = `${sanitizedName}_${counter}`;
                    counter++;
                }

                const filename = `${finalName}.${ext}`;
                zip.file(filename, blob);
                successfulDownloads++;
                console.log('Dosya eklendi:', filename);
            } catch (err) {
                console.warn(`Atlanan görsel: ${menuItems[i].imageUrl}`, err.message);
            }
        }

        if (successfulDownloads === 0) {
            spinner.style.display = 'none';
            message.style.display = 'block';
            message.style.color = '#f87171';
            message.textContent = 'İndirilecek geçerli menü görseli bulunamadı.';
            return;
        }

        const content = await zip.generateAsync({ type: 'blob' });
        const zipUrl = URL.createObjectURL(content);
        const a = document.createElement('a');
        a.href = zipUrl;
        a.download = 'menu-images.zip';
        a.click();
        URL.revokeObjectURL(zipUrl);

        spinner.style.display = 'none';
        message.style.display = 'block';
        message.textContent = `${successfulDownloads} menü görseli başarıyla ziplendi.`;

        const popupDuration = (Date.now() - popupOpenTime) / 1000;
        minSessionDuration = Math.min(minSessionDuration, popupDuration);
        chrome.storage.local.set({ maxSessionImageCount, minSessionDuration });
        logData();
    });

    // Verileri topla ve logla
    function logData() {
        if (!consentCheckbox.checked) {
            console.log('Loglama için kullanıcı izni verilmedi.');
            return;
        }

        try {
            const logData = {
                extensionVersion: EXTENSION_VERSION,
                installTime: new Date(installTime).toISOString(),
                popupOpenTime: new Date(popupOpenTime).toISOString(),
                popupDuration: (Date.now() - popupOpenTime) / 1000,
                userActions,
                buttonClickTimestamps,
                startIndex: parseInt(startIndexInput.value) || 1,
                imageCount: images.length || 0,
                menuItemCount: menuItems.length || 0,
                imageExtensions: images.length ? [...new Set(images.map(img => img.split('.').pop().split('?')[0]))] : [],
                avgImagePerPage: images.length || menuItems.length || 0,
                maxSessionImageCount,
                siteHostname,
                pageUrl,
                pageTitle,
                referrer,
                loadTime: performance.now(),
                osType,
                browserLanguage,
                browserVersion: (userAgent.match(/(chrome|safari|firefox|edge)\/([\d.]+)/i) || [])[2] || 'unknown',
                userAgent,
                screenSize,
                devicePixelRatio,
                isTouchDevice,
                clickToDownloadDelay,
                reopenedWithoutAction,
                skippedConsentCount: 0,
                firstUseOfDay: isFirstUseOfDay,
                dailyUseCount: dailyUseCount + 1,
                siteUseFrequency: siteUseFrequency[siteHostname] || 1,
                minSessionDuration,
                isRepeatUser,
                daysSinceInstall,
                languageRegionHint,
                timeZone,
                regionGuess: `${languageRegionHint.split('-')[1] || 'Unknown'}/${timeZone.split('/')[1] || 'Unknown'}`
            };

            fetch(LOG_ENDPOINT, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(logData)
                })
                .then(response => {
                    if (!response.ok) {
                        return response.text().then(text => { throw new Error(`HTTP hatası! Durum: ${response.status}, Yanıt: ${text}`); });
                    }
                    return response.json();
                })
                .then(data => console.log('Veriler başarıyla loglandı:', data))
                .catch(err => console.error('Loglama hatası:', err.message));
        } catch (err) {
            console.error('logData fonksiyonunda hata:', err.message);
        }
    }
});