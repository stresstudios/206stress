import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, ContactBlock, LegalPage } from "@/components/legal";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "The terms for using madebystress.com and booking Stress Studios.",
};

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="December 29, 2026">
      <section>
        <p>
          These terms are an agreement between you and Stress Studios, LLC (&quot;Stress
          Studios,&quot; &quot;we,&quot; &quot;us&quot;). They cover your use of madebystress.com
          (the &quot;Site&quot;) and the services you book through it, including studio sessions,
          mixing and mastering, music videos, reels, podcasts and photo shoots (the
          &quot;Services&quot;). By creating an account or making a booking, you agree to these
          terms and to our <Link href="/privacy">Privacy Policy</Link>. Questions go to {mail}.
        </p>
      </section>

      <section>
        <h2>1. Your account</h2>
        <ul>
          <li>
            You must be at least 16 to create an account and book. If you are 16 or 17, you need
            permission from a parent or guardian, who also accepts these terms for you. Someone
            under 16 may attend a session only when a parent or guardian books it and accepts these
            terms for them.
          </li>
          <li>
            Give accurate contact details and keep them current. We use them for confirmations,
            receipts, quotes and reminders.
          </li>
          <li>
            You are responsible for activity on your account. Keep your passkeys, email, phone and
            Google account secure, and tell us at {mail} if you think someone else has accessed
            your account.
          </li>
        </ul>
      </section>

      <section>
        <h2>2. Booking and payment</h2>
        <ul>
          <li>
            <strong>Holds.</strong> When you choose a time, it is held for you for 15 minutes while
            you pay. If payment isn&apos;t completed in that time, the hold is released.
          </li>
          <li>
            <strong>Confirmation.</strong> A booking is confirmed only once your payment is
            received and you get a confirmation email. Times shown on the Site are those when the
            room and the required team are free, but a booking isn&apos;t guaranteed until it is
            confirmed.
          </li>
          <li>
            <strong>Deposits.</strong> Many Services require a deposit when you book, and some let
            you pay in full instead. The amount is shown before you pay.
          </li>
          <li>
            <strong>Balances.</strong> Any remaining balance is due at your session for scheduled
            sessions, or when the work is delivered for projects like mixing, mastering, videos
            and reels. We may hold back final files until the balance is paid.
          </li>
          <li>
            <strong>Quotes.</strong> For Services priced by quote, the deposit secures your
            project, and we send you a quote for the final price before work begins. If you
            don&apos;t accept the quote, contact us; see section 3 for the deposit.
          </li>
          <li>
            <strong>Prices.</strong> Prices are in US dollars and shown on the Site. Hourly
            sessions are billed for the hours booked. Time you add during a session is billed at
            the same rate, if the room is available. We may change prices, but changes don&apos;t
            affect bookings already confirmed.
          </li>
          <li>
            <strong>Payment processing.</strong> Card payments are processed by Square under its
            own terms. Payments in person may be recorded by our staff.
          </li>
        </ul>
      </section>

      <section id="3-cancellations">
        <h2>3. Cancellations, rescheduling and refunds</h2>
        <ul>
          <li>
            <strong>If you reschedule</strong> at least 1 hour before your session starts, we will
            move your booking and your payment to a new available time once, at no charge.
          </li>
          <li>
            <strong>If you cancel</strong> at least 1 hour before your session starts, everything
            you paid is refunded, including your deposit.
          </li>
          <li>
            <strong>What isn&apos;t refunded.</strong> No-shows, and cancellations or reschedules
            made less than 1 hour before your session starts, are not refunded. If you arrive late,
            your session still ends at the booked time.
          </li>
          <li>
            <strong>Quoted projects.</strong> If you decline a quote before work begins, your
            deposit is refunded. Once work has started, payments for work already completed
            aren&apos;t refundable.
          </li>
          <li>
            <strong>If we cancel</strong> (for example because of illness, equipment failure or an
            emergency), you can choose a full refund of what you paid for that booking or a new
            time.
          </li>
          <li>
            To cancel or reschedule, email {mail} with your booking details. Approved refunds go
            back to the original payment method and can take several business days to appear.
          </li>
        </ul>
      </section>

      <section>
        <h2>4. At the studio</h2>
        <ul>
          <li>
            Treat our team, other clients and the space with respect. We may end a session without
            a refund for harassment, threats, violence, illegal activity, or behavior that puts
            people or equipment at risk.
          </li>
          <li>
            You and your guests must follow staff instructions about equipment and the space.
            Illegal drugs and weapons are not allowed.
          </li>
          <li>
            You are responsible for damage to the studio or equipment caused by you or your guests,
            beyond normal wear and tear.
          </li>
          <li>
            You are responsible for your own belongings. We aren&apos;t responsible for items that
            are lost, stolen or left behind.
          </li>
          <li>
            Back up anything important. We keep session files for a reasonable time as a courtesy,
            but we don&apos;t guarantee long-term storage. Ask us about getting your files before
            you leave.
          </li>
        </ul>
      </section>

      <section id="5-content">
        <h2>5. Your content and ownership</h2>
        <ul>
          <li>
            <strong>You own your work.</strong> Your music, lyrics, recordings, footage and other
            material you bring or create in a session belong to you (or whoever you&apos;ve agreed
            they belong to).
          </li>
          <li>
            <strong>Master files after payment.</strong> The master files we produce for you (such
            as final recordings, mixes, masters and edited video) stay the property of Stress
            Studios until your payment is collected in full. Once it is, ownership of those files
            passes to you, subject to the rights of others (for example samples, beats or other
            artists). Until then, you may not release, distribute or sell them.
          </li>
          <li>
            <strong>You must have the rights.</strong> You confirm you have permission to use
            everything you bring, including samples, beats, lyrics, likenesses and third-party
            material. You are responsible for clearing them.
          </li>
          <li>
            <strong>Our permission to work with it.</strong> You let us copy, store, edit and
            process your material only as needed to provide the Services.
          </li>
          <li>
            <strong>Promotion.</strong> Unless you opt out, you allow us to use your work from
            your sessions, your name, and photos or video of you taken at the studio to promote
            Stress Studios, for example on our website and social media. This permission is free of
            charge and doesn&apos;t change who owns your work. To opt out, tick &quot;Don&apos;t use
            my work, name or images to promote Stress Studios&quot; on your{" "}
            <Link href="/account#promotion">account page</Link>. Once you opt out, we won&apos;t use
            your material in new promotion.
          </li>
          <li>
            <strong>Credit.</strong> We appreciate a credit such as &quot;Recorded at Stress
            Studios&quot; where credits are listed, but it isn&apos;t required.
          </li>
          <li>
            Our tools, presets, templates and the Site itself remain ours.
          </li>
        </ul>
      </section>

      <section>
        <h2>6. Using the Site</h2>
        <p>Don&apos;t:</p>
        <ul>
          <li>make bookings you don&apos;t intend to keep, or book in someone else&apos;s name without permission;</li>
          <li>use payment methods you aren&apos;t authorized to use;</li>
          <li>
            try to get into accounts or parts of the Site that aren&apos;t yours, interfere with how
            it works, or scrape it with automated tools;
          </li>
          <li>use the Site for anything illegal.</li>
        </ul>
        <p>
          We may suspend or close accounts that break these terms. You can stop using the Site at
          any time and ask us to delete your account (see the{" "}
          <Link href="/privacy">Privacy Policy</Link>).
        </p>
        <p>
          Connecting Google sign-in or a Google Calendar is optional and is also subject to
          Google&apos;s terms. You can disconnect it at any time from your account page.
        </p>
      </section>

      <section>
        <h2>7. Disclaimers</h2>
        <p>
          We provide the Services with professional care. Creative results are subjective, so we
          don&apos;t promise a particular commercial or artistic outcome. Except as stated in these
          terms, the Site and Services are provided &quot;as is,&quot; and to the extent the law
          allows, we disclaim implied warranties of merchantability, fitness for a particular
          purpose and non-infringement. We don&apos;t guarantee the Site will always be available
          or free of errors.
        </p>
      </section>

      <section>
        <h2>8. Limitation of liability</h2>
        <p>
          To the extent the law allows, Stress Studios is not liable for indirect, incidental,
          special, consequential or punitive damages, or for lost profits, revenue, data or
          opportunities. Our total liability for any claim relating to the Site or a booking is
          limited to the amount you paid us for that booking. Nothing in these terms limits
          liability that can&apos;t legally be limited, such as for gross negligence or willful
          misconduct.
        </p>
      </section>

      <section>
        <h2>9. Indemnity</h2>
        <p>
          You agree to cover Stress Studios&apos; losses and reasonable legal costs from claims
          by others arising out of material you bring or use (including claims that it infringes
          someone&apos;s rights), damage caused by you or your guests, or your breach of these terms.
        </p>
      </section>

      <section>
        <h2>10. Governing law and disputes</h2>
        <p>
          These terms are governed by the laws of the State of Washington, without regard to
          conflict-of-law rules. Before filing a claim, please contact us at {mail} so we can try to
          resolve it informally. Any legal action must be brought in the state or federal courts
          located in King County, Washington, and you and we consent to those courts. Either party
          may bring an eligible claim in small claims court.
        </p>
      </section>

      <section>
        <h2>11. Changes and other terms</h2>
        <ul>
          <li>
            We may update these terms. We&apos;ll change the date at the top, and for significant
            changes we&apos;ll give notice on the Site or by email. The terms in effect when you
            booked apply to that booking.
          </li>
          <li>
            If any part of these terms can&apos;t be enforced, the rest stays in effect. Not
            enforcing a term isn&apos;t a waiver of it. You may not transfer these terms. We may
            transfer them as part of a sale or reorganization of our business.
          </li>
          <li>
            These terms, the Privacy Policy and anything we agree with you in writing for a specific
            project are the whole agreement between us. If a written project agreement conflicts
            with these terms, the project agreement wins for that project.
          </li>
        </ul>
      </section>

      <section>
        <h2>12. Contact us</h2>
        <ContactBlock />
      </section>
    </LegalPage>
  );
}
