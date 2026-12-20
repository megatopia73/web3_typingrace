import {Duplex} from 'node:stream';

// Exercise Node's HTTP parser, cookie middleware and actual Express routes
// without binding a network port or contacting the operator's RPC endpoint.
export function request(server,path,body,cookie,{origin,host='localhost:4179',encrypted=false}={}){
  return new Promise((resolve,reject)=>{
    const payload=body?JSON.stringify(body):'';
    const headers=[
      (body?'POST':'GET')+' /api/'+path+' HTTP/1.1','Host: '+host,
      'Connection: close','Content-Type: application/json',
      'Content-Length: '+Buffer.byteLength(payload)
    ];
    if(origin)headers.push('Origin: '+origin);
    if(cookie)headers.push('Cookie: '+cookie);
    let raw='';
    const socket=new Duplex({
      read(){},
      write(chunk,encoding,done){raw+=chunk.toString();done()}
    });
    socket.encrypted=encrypted;
    socket.on('error',reject);
    socket.on('finish',()=>{
      socket.destroy();
      try{
        const [head,data]=raw.split('\r\n\r\n');
        const token=head.match(/set-cookie: (mr_[a-z0-9_]+=[^;]+)/i)?.[1];
        resolve({status:Number(head.split(' ')[1]),token,data:JSON.parse(data)});
      }catch(error){reject(error)}
    });
    server.emit('connection',socket);
    socket.push([...headers,'',payload].join('\r\n'));
  });
}
