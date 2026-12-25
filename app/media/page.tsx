import { PrivateMediaLibrary } from "@/components/PrivateMediaLibrary";
export const metadata = {title:"My media — s3r.ch",robots:{index:false,follow:false}};
export default function MediaPage() {
  const tenant=process.env.NEXT_PUBLIC_MEDIA_TENANT_ID;
  return <PrivateMediaLibrary tenant={tenant && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenant) ? tenant : null} />;
}
