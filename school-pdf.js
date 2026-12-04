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
  // Fonts and all drawing are local. Only the title uses the app's Marker font.
  let marker=false;
  try{if(document.fonts){await document.fonts.load('38px "Permanent Marker"');marker=document.fonts.check('38px "Permanent Marker"');}}catch{}
  const pages=[],BOTTOM=HEIGHT-116,BODY_X=MARGIN+22,BODY_WIDTH=WIDTH-2*MARGIN-44;
  const INK='#253d34',MUTED='#596b61',LINE='#d8dfd8';
  let canvas,context,y,pageNumber=0,activeWeek=null,currentSection=null;
  function font(size,bold=false,color=INK){context.font=`${bold?'600 ':''}${size}px Arial, sans-serif`;context.fillStyle=color;context.textBaseline='top';}
  function rule(top){context.strokeStyle=LINE;context.lineWidth=1;context.beginPath();context.moveTo(MARGIN,top);context.lineTo(WIDTH-MARGIN,top);context.stroke();}
  function startPage(){
    pageNumber++;canvas=document.createElement('canvas');canvas.width=WIDTH;canvas.height=HEIGHT;
    context=canvas.getContext('2d');if(!context)throw Error('PDF-Ausgabe nicht verfügbar');
    context.fillStyle='#fff';context.fillRect(0,0,WIDTH,HEIGHT);
    context.fillStyle='#577b67';context.fillRect(MARGIN,66,54,5);
    font(17,false,MUTED);context.fillText('FÖRDERDOKUMENTATION',MARGIN,88);
    y=124;
    font(38,true);if(marker)context.font='38px "Permanent Marker", Arial, sans-serif';
    for(const row of wrap(context,title,WIDTH-2*MARGIN)){context.fillText(row,MARGIN,y);y+=49;}
    font(20,false,MUTED);for(const row of wrap(context,subtitle,WIDTH-2*MARGIN)){if(row){context.fillText(row,MARGIN,y);y+=29;}}
    y+=18;rule(y);y+=28;activeWeek=null;
  }
  function finishPage(){
    rule(HEIGHT-90);font(17,false,MUTED);context.fillText('Gruppenbuch.  ·  '+title.replace(/^Gruppenbuch\s*[·.]?\s*/,''),MARGIN,HEIGHT-69);
    const label='Seite '+pageNumber;context.fillText(label,WIDTH-MARGIN-context.measureText(label).width,HEIGHT-69);
    const encoded=atob(canvas.toDataURL('image/jpeg',.94).split(',')[1]);pages.push(Uint8Array.from(encoded,char=>char.charCodeAt(0)));canvas.width=1;canvas.height=1;
  }
  async function nextPage(){finishPage();await new Promise(resolve=>setTimeout(resolve,0));startPage();}
  function week(section,continued=false){
    if(!section.weekKey||activeWeek===section.weekKey)return;
    context.fillStyle='#eef2eb';context.fillRect(MARGIN,y,WIDTH-2*MARGIN,49);
    if(section.weekSchoolLabel){font(22);if(marker)context.font='22px "Permanent Marker", Arial, sans-serif';context.fillText(section.weekSchoolLabel,MARGIN+17,y+11);const nextX=MARGIN+17+context.measureText(section.weekSchoolLabel).width+22;font(19,false,MUTED);context.fillText((section.weekCalendarLabel||'')+(continued?' · Fortsetzung':''),nextX,y+14);}else{font(21,true);context.fillText(section.weekLabel+(continued?' · Fortsetzung':''),MARGIN+17,y+12);}
    font(19,false,MUTED);const range=section.weekRange||'';context.fillText(range,WIDTH-MARGIN-17-context.measureText(range).width,y+14);
    y+=70;activeWeek=section.weekKey;
  }
  function entryTitle(section,continued=false){
    font(25,true);for(const row of wrap(context,(section.dateLabel||section.heading)+(continued?' · Fortsetzung':''),BODY_WIDTH)){context.fillText(row,BODY_X,y);y+=34;}
    if(section.modeLabel){font(19,false,MUTED);context.fillText(section.modeLabel,BODY_X,y+2);y+=33;}
    y+=12;
  }
  function blocks(section){
    const lines=section.lines||[],out=[];
    for(let i=0;i<lines.length;i++){
      const text=String(lines[i]);
      if(section.modeLabel&&(text==='Integrativ in der Klasse'||text==='Keine Kinder eingetragen'))continue;
      if(text==='Kinder:'){out.push({label:'KINDER',text:''});continue;}
      if(text.startsWith('Notiz: '))out.push({label:'DOKUMENTATION',text:text.slice(7)});
      else out.push({label:'',text});
    }
    if(!out.some(b=>b.label==='DOKUMENTATION')&&section.modeLabel)out.push({label:'DOKUMENTATION',text:'Keine zusätzliche Notiz.'});
    return out.map(b=>{font(23);return {...b,rows:b.text?wrap(context,b.text,BODY_WIDTH):[]};});
  }
  startPage();
  for(const section of sections){
    currentSection=section;
    const content=blocks(section);font(25,true);const headingHeight=wrap(context,section.dateLabel||section.heading,BODY_WIDTH).length*34+(section.modeLabel?33:0)+12;
    const bodyHeight=content.reduce((n,b)=>n+(b.label?30:0)+b.rows.length*34+14,0);
    const weekHeight=section.weekKey!==activeWeek&&section.weekKey?70:0;
    // Keep ordinary records together; split only entries taller than a page.
    if(y+weekHeight+headingHeight+Math.min(bodyHeight,180)+24>BOTTOM||y+weekHeight+headingHeight+bodyHeight+24>BOTTOM&&headingHeight+bodyHeight+70<1050)await nextPage();
    week(section);entryTitle(section);
    async function room(height){if(y+height<=BOTTOM)return;await nextPage();week(currentSection,true);entryTitle(currentSection,true);}
    for(const block of content){
      if(block.label){await room(64);font(17,true,MUTED);context.fillText(block.label,BODY_X,y);y+=30;}
      for(const row of block.rows){await room(34);font(23);context.fillText(row,BODY_X,y);y+=34;}
      y+=14;
    }
    y+=4;rule(y);y+=27;
  }
  finishPage();return fromJpegs(pages);
}
async function download(title,subtitle,sections,filename){
  const data=await create(title,subtitle,sections),blob=new Blob([data],{type:'application/pdf'}),url=URL.createObjectURL(blob);
  const link=document.createElement('a');link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
window.SchoolPDF={create,download,fromJpegs};
})();
