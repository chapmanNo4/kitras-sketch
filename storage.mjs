const DB = 'kitras-sketch-v01';
let connection;

function database() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('pages', { keyPath: 'id' });
      open.result.createObjectStore('images', { keyPath: 'id' });
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('Đang có một cửa sổ KITRAS dùng bộ nhớ.'));
  }).catch((error) => { connection = undefined; throw error; });
  return connection;
}

async function read(store, id) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const items = db.transaction(store).objectStore(store);
    const request = id === undefined ? items.getAll() : items.get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listPages() {
  return (await read('pages')).sort((a, b) => b.updated - a.updated);
}

export async function openPage(id) {
  const page = await read('pages', id);
  if (!page) throw new Error('Không tìm thấy bản phác.');
  if (page.background) {
    const image = await read('images', page.background.id);
    if (!image) throw new Error('Không tìm thấy ảnh nền của bản phác.');
    page.background.data = image.data;
  }
  return page;
}

export async function savePage(page) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(['pages', 'images'], 'readwrite');
    const pages = transaction.objectStore('pages');
    const images = transaction.objectStore('images');
    const background = page.background;
    if (background) {
      const existing = images.getKey(background.id);
      existing.onsuccess = () => {
        if (existing.result === undefined) images.put({ id: background.id, data: background.data });
      };
    }
    const metadata = background ? { id: background.id, name: background.name, opacity: background.opacity, visible: background.visible } : null;
    pages.put({ ...page, background: metadata });
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error ?? new Error('Không lưu được bản phác.'));
  });
}
