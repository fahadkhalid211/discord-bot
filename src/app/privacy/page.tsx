import type { Metadata } from "next";
import LegalPage, { type LegalSection } from "../components/LegalPage";

export const metadata: Metadata = {
  title: "Privacy Policy | Shane AI",
  description: "How Shane AI collects, uses and protects personal information in the Serenity Method Discord community.",
};

const SECTIONS: LegalSection[] = [
  {
    title: "Introduction",
    body: [
      "Serenity Method is committed to protecting the privacy and personal information of individuals using Shane AI within its Discord mentorship community.",
      "This Privacy Policy explains what information may be collected, how it is processed and the rights available to users.",
    ],
  },
  {
    title: "Information We Collect",
    body: [
      "Depending on the features enabled, Shane AI may process:",
      {
        list: [
          "Discord usernames and user IDs.",
          "Discord server and channel identifiers.",
          "Messages and questions submitted to the bot.",
          "Conversation history and follow-up questions.",
          "Voice messages and associated transcriptions.",
          "Interaction timestamps.",
          "Membership and access permissions.",
          "Technical error logs and usage information.",
          "Feedback submitted by community members.",
        ],
      },
      "Users should avoid submitting passwords, banking credentials, guest identification documents or other unnecessary sensitive personal information.",
    ],
  },
  {
    title: "How We Use Information",
    body: [
      "Information may be processed to:",
      {
        list: [
          "Generate relevant AI responses.",
          "Maintain conversation context.",
          "Answer questions relating to Serenity Method educational content.",
          "Verify authorised membership.",
          "Improve response accuracy and functionality.",
          "Identify frequently asked questions.",
          "Produce internal usage and performance reports.",
          "Investigate technical issues and inappropriate usage.",
          "Maintain the security of the service.",
        ],
      },
    ],
  },
  {
    title: "Artificial Intelligence Processing",
    body: [
      "Shane AI uses artificial intelligence to process questions and generate educational responses.",
      "Messages and voice transcriptions may be transmitted to third-party AI service providers where necessary to generate responses.",
      "Serenity Method does not authorise the use of Discord message content to train artificial intelligence models unless the necessary permissions and legal requirements have been satisfied.",
    ],
  },
  {
    title: "Voice Messages",
    body: [
      "Where voice functionality is enabled, audio messages may be processed by transcription services to convert spoken questions into text.",
      "Transcriptions may be used to generate responses and maintain relevant conversation context.",
      "Prerecorded audio responses may also be provided as part of the educational experience.",
    ],
  },
  {
    title: "Third-Party Service Providers",
    body: [
      "Shane AI may use third-party providers for:",
      {
        list: [
          "Discord messaging and authentication.",
          "Artificial intelligence processing.",
          "Voice transcription.",
          "Cloud hosting and database storage.",
          "Educational knowledge retrieval.",
          "Technical monitoring and reporting.",
        ],
      },
      "Information is shared only where reasonably necessary to provide, secure and maintain the service or where legally required.",
      "Serenity Method does not sell users' personal information.",
    ],
  },
  {
    title: "Lawful Basis for Processing",
    body: [
      "Where UK GDPR or other applicable data protection legislation applies, personal information may be processed on the basis of:",
      {
        list: [
          "Performance of a contract or provision of requested services.",
          "Legitimate interests in operating, securing and improving the service.",
          "Compliance with legal obligations.",
          "Consent where legally required.",
        ],
      },
    ],
  },
  {
    title: "Data Retention",
    body: [
      "Personal information and conversation records are retained only for as long as reasonably necessary for their stated purposes, subject to applicable legal obligations.",
      "Retention periods may vary depending on the type of information and its operational purpose.",
      "Users may request deletion of their personal information by contacting the administration team.",
    ],
  },
  {
    title: "Data Security",
    body: [
      "Serenity Method will take reasonable technical and organisational measures to protect personal information against unauthorised access, misuse, disclosure or loss.",
      "However, no online service can guarantee absolute security.",
    ],
  },
  {
    title: "Administrator Access",
    body: [
      "Authorised Serenity Method administrators may access relevant bot interactions for legitimate purposes including quality assurance, technical support, safeguarding, investigating misuse and improving educational support.",
      "Access should be restricted to individuals who require it to perform their responsibilities.",
    ],
  },
  {
    title: "International Data Transfers",
    body: [
      "Certain service providers may process information outside the United Kingdom.",
      "Where applicable, appropriate safeguards will be used to protect personal information transferred internationally in accordance with relevant data protection legislation.",
    ],
  },
  {
    title: "Your Data Protection Rights",
    body: [
      "Depending on applicable legislation, users may have the right to:",
      {
        list: [
          "Access their personal information.",
          "Correct inaccurate information.",
          "Request deletion of personal information.",
          "Restrict or object to certain processing activities.",
          "Request data portability.",
          "Withdraw consent where processing relies on consent.",
          "Submit a complaint to the relevant data protection authority.",
        ],
      },
      <p key="ico">
        UK users may also contact the Information Commissioner&apos;s Office at{" "}
        <a href="https://www.ico.org.uk" target="_blank" rel="noopener noreferrer" className="text-fg underline underline-offset-2 hover:text-accent">
          www.ico.org.uk
        </a>
        .
      </p>,
    ],
  },
  {
    title: "Children's Privacy",
    body: [
      "Shane AI is intended for authorised members of the Serenity Method mentorship community.",
      "The service is not intended for children under 18.",
    ],
  },
  {
    title: "Discord Privacy",
    body: [
      "Discord independently processes information in accordance with its own Privacy Policy.",
      "Users should review Discord's Privacy Policy to understand how information is handled by the Discord platform.",
    ],
  },
  {
    title: "Changes to This Policy",
    body: [
      "This Privacy Policy may be updated to reflect changes in technology, functionality, operational practices or legal requirements.",
      "Material changes will be communicated where appropriate.",
    ],
  },
  {
    title: "Contact",
    body: [
      "For privacy enquiries, personal information requests or concerns regarding data processing, please contact the Serenity Method administration team through the official Discord community or designated privacy email address.",
    ],
  },
];

export default function PrivacyPage() {
  return <LegalPage title="Privacy Policy" effective="1 December 2026" sections={SECTIONS} />;
}
