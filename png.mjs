const PHYS=0x70485973;
const IDAT=0x49444154;
const IHDR=0x49484452;

function crc32(bytes) {
  let crc=0xffffffff;
  for (const byte of bytes) {
    crc^=byte;
    for (let bit=0;bit<8;bit+=1) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (crc^0xffffffff)>>>0;
}

export async function pngWithPaper(blob,width,height,paper) {
  const bytes=new DataView(await blob.arrayBuffer());
  if (bytes.byteLength<33 || bytes.getUint32(0)!==0x89504e47 || bytes.getUint32(12)!==IHDR) throw new Error('Tệp PNG không hợp lệ.');
  const chunk=new Uint8Array(21);
  const field=new DataView(chunk.buffer);
  field.setUint32(0,9);
  field.setUint32(4,PHYS);
  field.setUint32(8,Math.round(width*1000/paper.mmWidth));
  field.setUint32(12,Math.round(height*1000/paper.mmHeight));
  field.setUint8(16,1);
  field.setUint32(17,crc32(chunk.subarray(4,17)));
  const pieces=[blob.slice(0,33),chunk];
  let keptFrom=33;
  for (let offset=33;offset+12<=bytes.byteLength;) {
    const next=offset+bytes.getUint32(offset)+12;
    if (next>bytes.byteLength) throw new Error('Tệp PNG không đầy đủ.');
    const type=bytes.getUint32(offset+4);
    if (type===IDAT) break;
    if (type===PHYS) {
      pieces.push(blob.slice(keptFrom,offset));
      keptFrom=next;
    }
    offset=next;
  }
  pieces.push(blob.slice(keptFrom));
  return new Blob(pieces,{type:'image/png'});
}
