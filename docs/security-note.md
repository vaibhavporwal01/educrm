# EduCRM security note

Goal: student data opens only on registered office devices on the office network, and nobody can carry it out.

## Every request passes six checks on the server
1. **Signed in.** The session is live and not locked.
2. **Registered device.** The browser holds a private key that the page itself can't export. A stolen password or copied session fails on another device.
3. **Signed request.** Each request is signed, expires after 2 minutes and works once. Copying or changing it fails.
4. **Office network.** The visitor's IP address must belong to a registered office network.
5. **Role.** Counsellors reach their own students, leads their team, managers everyone.
6. **Recorded.** The action goes into the access register, allowed or refused.

## Contacts stay sealed
- Phone numbers and emails are encrypted in the database (AES-256-GCM). The app only ever sends the masked form, such as ••••• ••210.
- There is no reveal button for any role. Staff press Call or Send, and the gateway connects them.
- Numbers and emails typed inside messages are sealed before saving. Staff can't send personal contact details.

## Nothing leaves in bulk
There is no export. Lists stop at 25 rows and carry no full contacts. Opening more than 30 students in 10 minutes locks the session and alerts the team lead.

## The register shows tampering
The database refuses edits and deletions. Each entry is chained to the one before it, so a changed entry shows up when the register is checked.

## Privacy law (DPDP Rules, main duties from 13 May 2027)
| Duty | How EduCRM helps |
|---|---|
| Encryption or masking | Both |
| Access control and logs | Six checks, access register |
| Keep logs for one year | Register entries can't be deleted from the app |
| Consent and withdrawal | Consent is recorded with its date. Withdrawing it stops all contact |
| Breach response | Revoke devices, then use the register to list affected students |

## Honest limits
- Software can't stop someone photographing a screen. A name and time watermark helps trace it.
- A person with full database owner rights could rebuild the whole register. In production, copy its latest hash to a separate system daily.
- Daily backups, a second sign-in step and an outside security test are needed before real use. The demo doesn't have them.
- The demo lets reviewers register their own browser with a code. In production this is off, and a manager approves each device.
- All data in the demo is synthetic.
