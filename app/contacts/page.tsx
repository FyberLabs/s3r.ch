import type {Metadata} from 'next';
import {ContactsWorkspace} from '@/components/ContactsWorkspace';
export const metadata:Metadata={title:'Contacts — s3r.ch',robots:{index:false,follow:false}};
export default function ContactsPage(){
 let origin:string|null=null;
 const target = process.env.NEXT_PUBLIC_CONTACTS_URL;
 if (target) {
   try {
     const url = new URL(target);
     if (url.protocol === "https:" && !url.username && !url.password) origin = url.origin;
   } catch { /* Keep contacts unavailable for malformed public configuration. */ }
 }
 return <ContactsWorkspace origin={origin}/>;
}
