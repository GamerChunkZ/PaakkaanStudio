// PNG skin -> .bskskin or .bskskin.png for Bus Simulator Kerala, all in the browser: the PNG never leaves the device.
// The key server hands out a new file ID and its keys; the game later asks it for the same keys.
// .bskskin: only the encrypted skin. Every game version with creator skins reads it.
// .bskskin.png (game 3.7.22 and later; older ones import the preview as the skin): a small marked preview PNG, which
// galleries show, then right after its last byte the encrypted skin. The game finds the skin there, so nothing may come
// between the two or after them.
// Encrypted skin, all integers little-endian:
//   4 "BSKE" | 4 version 1 | 16 file ID | 16 AES IV | n PNG, AES-256-CBC (PKCS7) | 32 HMAC-SHA256 of all before it
const keyServer = "https://skinkeys.paakkaanstudio.com";
const maxBytes = 32 * 1024 * 1024;
const maxSide = 8192;
const previewSide = 384;

function showPicked() {
    const file = document.getElementById('skin').files[0];
    document.getElementById('picked').innerText = file ? file.name : "Choose a PNG skin";
    show("");
}

function show(text, error) {
    const result = document.getElementById('result');
    result.innerText = text;
    result.classList.toggle('error', !!error);
}

async function handleEncrypt(withPreview) {
    const file = document.getElementById('skin').files[0];
    if (!file) {
        show("Choose a PNG skin first.", true);
        return;
    }
    const buttons = document.querySelectorAll('.encrypt');
    buttons.forEach(button => button.disabled = true);
    try {
        const png = new Uint8Array(await file.arrayBuffer());
        const problem = await checkPng(png, file);
        if (problem) {
            show(problem, true);
            return;
        }

        show("Encrypting...");
        let keys;
        try {
            const response = await fetch(keyServer + "/new", { method: "POST" });
            if (response.status === 429)
                throw new Error("Too many skins at once. Wait a minute and try again.");
            if (!response.ok)
                throw new Error("The key server said no (" + response.status + "). Try again later.");
            keys = await response.json();
        } catch (error) {
            show(error instanceof TypeError ? "Can't reach the key server. Check your internet and try again." : error.message, true);
            return;
        }

        const skin = await encryptSkin(png, keys);
        const result = withPreview
            ? new Blob([await makePreview(file), skin], { type: "image/png" })
            : new Blob([skin], { type: "application/octet-stream" });
        const name = file.name.replace(/\.png$/i, "") + (withPreview ? ".bskskin.png" : ".bskskin");
        download(result, name);
        show(name + " is ready (" + (result.size / 1024).toFixed(0) + " KB) and downloading.");
    } catch (error) {
        console.error(error);
        show("Something went wrong: " + error.message, true);
    } finally {
        buttons.forEach(button => button.disabled = false);
    }
}

// null if the game can use it, else the reason
async function checkPng(png, file) {
    const signature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    if (png.length < 8 || signature.some((b, i) => png[i] !== b))
        return "That file isn't a PNG. Choose a .png skin.";
    if (/\.bskskin/i.test(file.name))
        return "That skin is already encrypted. Choose your original PNG.";
    if (png.length > maxBytes)
        return "That PNG is over 32 MB. Make it smaller and try again.";
    try {
        const image = await createImageBitmap(file);
        const big = image.width > maxSide || image.height > maxSide;
        image.close();
        if (big)
            return "That PNG is larger than " + maxSide + " pixels on a side. Make it smaller and try again.";
    } catch {
        return "That PNG can't be read. Save it again and try once more.";
    }
    return null;
}

// The skin, small and without transparency, with "PREVIEW" in a strip below it. With the strip, at most previewSide
// pixels on a side.
async function makePreview(file) {
    const strip = 28;
    const image = await createImageBitmap(file);
    const scale = Math.min(1, previewSide / image.width, (previewSide - strip) / image.height);
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height + strip;
    const context = canvas.getContext('2d');
    context.fillStyle = "#808080";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    image.close();

    context.fillStyle = "#1a1a1a";
    context.fillRect(0, height, width, strip);
    context.fillStyle = "#ffffff";
    context.font = "bold 17px sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText("PREVIEW", width / 2, height + strip / 2 + 1, width);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob)
        throw new Error("the preview couldn't be made.");
    return blob;
}

async function encryptSkin(png, keys) {
    const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    const fileId = bytes(keys.fileId);
    const aesKey = await crypto.subtle.importKey("raw", bytes(keys.aes), "AES-CBC", false, ["encrypt"]);
    const macKey = await crypto.subtle.importKey("raw", bytes(keys.hmac), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);

    const iv = crypto.getRandomValues(new Uint8Array(16));
    const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, aesKey, png));

    const file = new Uint8Array(40 + body.length + 32);
    file.set(new TextEncoder().encode("BSKE"), 0);
    new DataView(file.buffer).setUint32(4, 1, true);
    file.set(fileId, 8);
    file.set(iv, 24);
    file.set(body, 40);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", macKey, file.subarray(0, 40 + body.length)));
    file.set(mac, 40 + body.length);
    return file;
}

function download(data, name) {
    const url = URL.createObjectURL(data);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
