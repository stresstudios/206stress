import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, ContactBlock, LegalPage } from "@/components/legal";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How Stress Studios collects, uses and protects your information.",
};

const mail = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="December 29, 2026">
      <section>
        <p>
          This policy explains what information Stress Studios, LLC
          (&quot;Stress Studios,&quot; &quot;we,&quot; &quot;us&quot;) collects
          when you use madebystress.com (the &quot;Site&quot;) and book our
          services, how we use it, who we share it with, and the choices you
          have. Questions go to {mail}.
        </p>
        <p>
          <strong>The short version:</strong> we collect what we need to run
          your account, book and get paid for sessions, and stay in touch about
          your bookings. We don&apos;t sell your information, and we never see
          your full card number. Our public pages show Google ads, which use
          cookies; you can turn off personalized ads (see section 7).
        </p>
      </section>

      <section>
        <h2>1. Information we collect</h2>
        <h3>Information you give us</h3>
        <ul>
          <li>
            <strong>Account details:</strong> your name, email address and
            mobile phone number.
          </li>
          <li>
            <strong>Booking details:</strong> the service, date, time and length
            you choose, any add-ons, and the notes or project details you write.
          </li>
          <li>
            <strong>Messages</strong> you send us by email or otherwise.
          </li>
        </ul>
        <h3>Information created when you sign in</h3>
        <ul>
          <li>
            <strong>Passkeys:</strong> if you create a passkey, we store only
            its public key and an identifier. Your fingerprint, face or device
            PIN never leaves your device and is never sent to us.
          </li>
          <li>
            <strong>Google sign-in:</strong> if you sign in with Google, Google
            shares your name, email address, profile picture and Google account
            identifier with us.
          </li>
          <li>
            <strong>One-time codes</strong> we email you to sign in or confirm
            your email address. They expire shortly after they are sent.
          </li>
        </ul>
        <h3>Payment information</h3>
        <p>
          Card payments are handled by Square. Your card details are entered
          into a secure Square form and go directly to Square. We never receive
          or store your full card number or security code. We keep a record of
          each payment: the amount, date, status, Square&apos;s payment
          reference. We also keep records of payments made in person (for
          example cash) that our staff record.
        </p>
        <h3>Google Calendar information</h3>
        <p>
          If you choose to connect a Google Calendar, see{" "}
          <a href="#google-calendar">section 4</a> for exactly what we access.
        </p>
        <h3>Information collected automatically</h3>
        <ul>
          <li>
            <strong>Cookies we set:</strong> only cookies needed for the Site to
            work. These keep you signed in, plus a short-lived security cookie
            (about 10 minutes) used while you connect a Google Calendar.
          </li>
          <li>
            <strong>Advertising cookies:</strong> our public pages (such as the
            home, booking, privacy and terms pages) show ads from Google
            AdSense. Google and its partners use cookies and similar
            technologies to show ads based on your visits to this and other
            websites, and to measure them. Google&apos;s use of advertising
            cookies lets it and its partners serve ads to you based on those
            visits. Ads don&apos;t load on your dashboard, account, checkout,
            sign-in or admin pages, and we don&apos;t give Google your name,
            email, booking or payment details. Learn more in{" "}
            <a href="https://policies.google.com/technologies/partner-sites">
              how Google uses information from sites that use its services
            </a>
            .
          </li>
          <li>
            <strong>Server logs:</strong> like most websites, our hosting
            provider records technical details of requests, such as IP address,
            browser type, the page requested and the time. These are used for
            security and fixing problems.
          </li>
        </ul>
      </section>

      <section>
        <h2>2. How we use your information</h2>
        <ul>
          <li>To create and secure your account and let you sign in.</li>
          <li>
            To show available times, hold and confirm your booking, take
            deposits and balances, and send quotes.
          </li>
          <li>
            To email you booking confirmations, receipts, quotes, payment
            requests and a reminder the day before your session.
          </li>
          <li>To let our team see, prepare for and run your session.</li>
          <li>
            To add sessions to Google Calendars you have connected, if you
            choose to.
          </li>
          <li>To answer your questions and give support.</li>
          <li>
            To keep business, tax and accounting records, prevent fraud and
            abuse, and meet our legal obligations.
          </li>
        </ul>
        <p>We don&apos;t send marketing emails or texts through the Site.</p>
      </section>

      <section>
        <h2>3. Who we share it with</h2>
        <p>
          We don&apos;t sell or rent your personal information, and we
          don&apos;t share it for advertising (Google&apos;s ad cookies,
          described in section 1, collect information directly in your browser
          on our public pages). We share it only as follows:
        </p>
        <ul>
          <li>
            <strong>Our team.</strong> The staff running your session, and
            studio management, can see your name, contact details, booking
            details, notes and payment status.
          </li>
          <li>
            <strong>Service providers</strong> who run parts of the Site for us,
            and only for that purpose:
            <ul className="mt-2">
              <li>Supabase: database, accounts and sign-in.</li>
              <li>Vercel: website hosting.</li>
              <li>Square: card payments.</li>
              <li>Resend: email delivery.</li>
              <li>Google AdSense: ads on our public pages (see section 1).</li>
              <li>
                Google: Google sign-in and Google Calendar, if you use them.
              </li>
              <li>
                Lark and Discord: internal team messaging. Booking details (your
                name, contact details, service, time, notes and payment status)
                are posted to our private team channels so staff know about new
                and upcoming sessions.
              </li>
            </ul>
          </li>
          <li>
            <strong>Legal reasons.</strong> When required by law, or to protect
            the rights, safety or property of you, us or others.
          </li>
          <li>
            <strong>Business transfers.</strong> If Stress Studios is sold,
            merged or reorganized, your information may pass to the new owner,
            still covered by this policy.
          </li>
        </ul>
      </section>

      <section id="google-calendar">
        <h2>4. Google Calendar</h2>
        <p>
          Connecting a Google Calendar is optional. You can connect one from
          your <Link href="/account#calendars">account page</Link>, and you can
          connect more than one Google account.
        </p>
        <ul>
          <li>
            <strong>Everyone</strong> grants permission to create calendar
            events (<code>calendar.events</code>). We use it only to add your
            confirmed Stress Studios sessions to that calendar. We don&apos;t
            read, change or delete your other events.
          </li>
          <li>
            <strong>Studio staff</strong> also grant free/busy access (
            <code>calendar.freebusy</code>). We use it only to see when they are
            busy so customers can&apos;t book them at those times. Free/busy
            shows only busy time ranges, never event titles, descriptions,
            locations or attendees.
          </li>
        </ul>
        <p>
          We store the Google account&apos;s email address and the access tokens
          Google gives us. Tokens are encrypted and can be read only by our
          servers. You can disconnect a calendar at any time from your account
          page, which deletes the tokens and asks Google to cancel our access.
          You can also remove access from your Google Account&apos;s security
          settings.
        </p>
        <p>
          Stress Studios&apos; use and transfer of information received from
          Google APIs follows the{" "}
          <a
            href="https://developers.google.com/terms/api-services-user-data-policy"
            target="_blank"
            rel="noreferrer"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements. We don&apos;t use Google
          user data for advertising, we don&apos;t sell it, we don&apos;t use it
          to train AI or machine-learning models, and people don&apos;t read it
          except with your permission, for security, or to comply with the law.
        </p>
      </section>

      <section>
        <h2>5. How long we keep it</h2>
        <ul>
          <li>
            Account information is kept while you have an account. If you ask us
            to delete it, we delete it unless we need to keep part of it as
            described below.
          </li>
          <li>
            Booking and payment records are kept as long as needed for tax,
            accounting and legal purposes, typically seven years.
          </li>
          <li>
            Google Calendar tokens are deleted as soon as you disconnect the
            calendar.
          </li>
          <li>
            Sign-in codes expire within minutes. Server logs are kept for a
            limited period by our hosting provider.
          </li>
        </ul>
      </section>

      <section>
        <h2>6. Security</h2>
        <p>
          The Site uses HTTPS. Sign-in is passwordless (passkeys, Google or
          one-time codes), so there are no passwords to leak. Database access is
          restricted, calendar tokens are encrypted, and card details are
          handled by Square. No system is perfectly secure, but we work to
          protect your information and will notify you if a breach affects you
          as required by law.
        </p>
      </section>

      <section>
        <h2>7. Your choices and rights</h2>
        <ul>
          <li>
            <strong>Access and correct:</strong> view and edit your details,
            sign-in methods, passkeys and calendars on your{" "}
            <Link href="/account">account page</Link>.
          </li>
          <li>
            <strong>Delete:</strong> email {mail} to have your account and
            personal information deleted. We&apos;ll confirm it&apos;s you
            first, and may keep records we must keep for legal or accounting
            reasons.
          </li>
          <li>
            <strong>Copy:</strong> email us to ask for a copy of the personal
            information we hold about you.
          </li>
          <li>
            <strong>Disconnect:</strong> disconnect Google sign-in or a Google
            Calendar at any time from your account page.
          </li>
          <li>
            <strong>Ads:</strong> turn off personalized ads from Google in{" "}
            <a href="https://adssettings.google.com">Google Ad Settings</a>, or
            opt out of personalized ads from many other ad companies at{" "}
            <a href="https://www.aboutads.info/choices">aboutads.info</a>. You
            can also block or delete cookies in your browser settings.
          </li>
        </ul>
        <p>
          Depending on where you live, you may have additional rights under
          local law. We won&apos;t treat you differently for using them. We aim
          to respond within 30 days.
        </p>
      </section>

      <section>
        <h2>8. Children</h2>
        <p>
          The Site is not intended for children under 13, and we don&apos;t
          knowingly collect their information. You must be 16 or older to create
          an account, and 16- and 17-year-olds need a parent&apos;s or
          guardian&apos;s permission. Bookings for anyone under 16 must be made
          by a parent or guardian. If you believe a child has given us
          information, contact us and we will delete it.
        </p>
      </section>

      <section>
        <h2>9. Where we process information</h2>
        <p>
          We are based in the United States, and our service providers may
          process information in the United States and other countries. By using
          the Site, you understand your information will be handled in the
          United States.
        </p>
      </section>

      <section>
        <h2>10. Changes to this policy</h2>
        <p>
          We may update this policy. We&apos;ll change the date at the top, and
          for significant changes we&apos;ll give notice on the Site or by
          email.
        </p>
      </section>

      <section>
        <h2>11. Contact us</h2>
        <ContactBlock />
        <p>
          See also our <Link href="/terms">Terms of Service</Link>.
        </p>
      </section>
    </LegalPage>
  );
}
