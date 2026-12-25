import {MemeEditor} from "@/components/MemeEditor";
export const metadata={title:"Image draft editor — s3r.ch",robots:{index:false,follow:false}};
export default function ImageEditorPage(){
 const tenant=process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;
 return <MemeEditor tenant={tenant&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenant)?tenant:null}/>;
}
