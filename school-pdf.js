/* Offline PDF report writer. Text is rendered locally so every child's name
   keeps the same Unicode characters supported by the device's system font. */
(()=>{
'use strict';
const WIDTH=1240,HEIGHT=1754,MARGIN=90;
function fromJpegs(pages){
  const encoder=new TextEncoder(),chunks=[],offsets=[0];let length=0;
  const add=part=>{const bytes=typeof part==='string'?encoder.encode(part):part;chunks.push(bytes);length+=bytes.length;};
  const object=(id,body)=>{offsets[id]=length;add(`${id} 0 obj\n`);body();add('\nendobj\n');};
  add('%PDF-1.4\n');add(new Uint8Array([37,226,227,207,211,10]));
  object(1,()=>add('<< /Type /Catalog /Pages 2 0 R >>'));
  object(2,()=>add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`));
  pages.forEach((jpeg,i)=>{
    const page=3+i*3,image=page+1,content=page+2;
    object(page,()=>add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`));
    object(image,()=>{add(`<< /Type /XObject /Subtype /Image /Width ${WIDTH} /Height ${HEIGHT} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);add(jpeg);add('\nendstream');});
    const commands='q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ';
    object(content,()=>add(`<< /Length ${encoder.encode(commands).length} >>\nstream\n${commands}\nendstream`));
  });
  const start=length;add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for(let i=1;i<offsets.length;i++)add(`${String(offsets[i]).padStart(10,'0')} 00000 n \n`);
  add(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);
  const output=new Uint8Array(length);let at=0;for(const chunk of chunks){output.set(chunk,at);at+=chunk.length;}return output;
}
function wrap(context,text,width){
  const lines=[];
  for(const paragraph of String(text).split(/\r?\n/)){
    let line='';
    for(const word of paragraph.split(/\s+/).filter(Boolean)){
      if(context.measureText(line?line+' '+word:word).width<=width){line=line?line+' '+word:word;continue;}
      if(line){lines.push(line);line='';}
      for(const char of word){if(line && context.measureText(line+char).width>width){lines.push(line);line='';}line+=char;}
    }
    lines.push(line);
  }
  return lines;
}
async function create(title,subtitle,sections){
  const pages=[];let canvas,context,y,pageNumber=0;
  const font=(size,bold=false)=>{context.font=`${bold?'bold ':''}${size}px Arial, sans-serif`;context.fillStyle='#182a22';};
  function startPage(){
    pageNumber++;canvas=document.createElement('canvas');canvas.width=WIDTH;canvas.height=HEIGHT;
    context=canvas.getContext('2d');if(!context)throw Error('PDF-Ausgabe nicht verfügbar');
    context.fillStyle='#fff';context.fillRect(0,0,WIDTH,HEIGHT);y=MARGIN;
    font(32,true);for(const line of wrap(context,title,WIDTH-2*MARGIN)){context.fillText(line,MARGIN,y);y+=42;}
    font(19);for(const line of wrap(context,subtitle,WIDTH-2*MARGIN)){context.fillText(line,MARGIN,y);y+=28;}
    y+=12;context.strokeStyle='#9ca99e';context.beginPath();context.moveTo(MARGIN,y);context.lineTo(WIDTH-MARGIN,y);context.stroke();y+=40;
  }
  function finishPage(){
    font(16);context.fillStyle='#627267';context.fillText(`Seite ${pageNumber}`,MARGIN,HEIGHT-45);
    const encoded=atob(canvas.toDataURL('image/jpeg',.92).split(',')[1]);
    pages.push(Uint8Array.from(encoded,char=>char.charCodeAt(0)));canvas.width=1;canvas.height=1;
  }
  async function line(text,size=21,bold=false){
    font(size,bold);const wrapped=wrap(context,text,WIDTH-2*MARGIN);
    for(const part of wrapped){
      if(y+size+10>HEIGHT-MARGIN){finishPage();await new Promise(resolve=>setTimeout(resolve,0));startPage();font(size,bold);}
      context.fillText(part,MARGIN,y);y+=size+10;
    }
  }
  startPage();
  for(const section of sections){
    if(y+100>HEIGHT-MARGIN){finishPage();await new Promise(resolve=>setTimeout(resolve,0));startPage();}
    await line(section.heading,24,true);
    for(const text of section.lines)await line(text);
    y+=22;
  }
  finishPage();return fromJpegs(pages);
}
async function download(title,subtitle,sections,filename){
  const data=await create(title,subtitle,sections),blob=new Blob([data],{type:'application/pdf'}),url=URL.createObjectURL(blob);
  const link=document.createElement('a');link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
window.SchoolPDF={create,download,fromJpegs};
})();
