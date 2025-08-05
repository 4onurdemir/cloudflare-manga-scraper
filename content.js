// Sayfadaki tüm <img> etiketlerini bul
const images = Array.from(document.querySelectorAll('img'))
    .map(img => img.src)
    .filter(src =>
        src &&
        (src.endsWith('.jpg') || src.endsWith('.jpeg') || src.endsWith('.png') || src.endsWith('.webp'))
    );

// Aynı olanları filtrele (gereksiz tekrarları önlemek için)
const uniqueImages = [...new Set(images)];

// Chrome'a her birini indir diye gönder
uniqueImages.forEach((src, index) => {
    const filename = src.split('/').pop().split('?')[0]; // dosya adını URL'den çek
    chrome.runtime.sendMessage({ action: "download", url: src, filename });
});