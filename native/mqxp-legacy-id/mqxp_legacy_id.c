/*
 * mqxp_legacy_id: DRAFT client channel security exit for prototype P-01 (spec 03, CON-075).
 *
 * Reproduces MQ Explorer Plus v1 MCASecurityExit: at MQXR_SEC_PARMS, take the user ID the application
 * passed in MQCSP and, when it is 1-12 characters, send it (space-padded to 12) as the channel identity.
 *
 * P-01 has to find out which MQCD field the C client really sends. SecurityUserData picks it:
 *   "MCA"     -> MQCD.MCAUserIdentifier (what v1 set through the .NET managed client)
 *   "REMOTE"  -> MQCD.RemoteUserIdentifier
 *   "BOTH"    -> both (default)
 * Add "TRACE" (for example "BOTH TRACE") to print each call to stderr. Never prints a password.
 *
 * Not production code: built only for the prototype; the shipped exit (CON-076) is decided after P-01.
 */
#include <stdio.h>
#include <string.h>
#include <cmqc.h>
#include <cmqxc.h>

#if defined(_WIN32)
#define MQXP_EXPORT __declspec(dllexport)
#else
#define MQXP_EXPORT __attribute__((visibility("default")))
#endif

static int has_word(const MQCHAR *data, size_t len, const char *word) {
  char buf[MQ_EXIT_DATA_LENGTH + 1];
  size_t n = len < MQ_EXIT_DATA_LENGTH ? len : MQ_EXIT_DATA_LENGTH;
  memcpy(buf, data, n);
  buf[n] = '\0';
  return strstr(buf, word) != NULL;
}

static void set_padded(MQCHAR *field, const char *value, size_t valueLen) {
  memset(field, ' ', MQ_USER_ID_LENGTH);
  memcpy(field, value, valueLen);
}

MQXP_EXPORT void MQENTRY MQXPLegacyId(PMQCXP pCxp, PMQCD pCd, PMQLONG pDataLength, PMQLONG pAgentBufferLength,
                                      PMQVOID pAgentBuffer, PMQLONG pExitBufferLength, PMQPTR pExitBufferAddr) {
  (void)pDataLength; (void)pAgentBufferLength; (void)pAgentBuffer; (void)pExitBufferLength; (void)pExitBufferAddr;

  const MQCHAR *ud = pCxp->ExitData;
  int trace = has_word(ud, MQ_EXIT_DATA_LENGTH, "TRACE");
  int wantMca = has_word(ud, MQ_EXIT_DATA_LENGTH, "MCA") || has_word(ud, MQ_EXIT_DATA_LENGTH, "BOTH") ||
                !has_word(ud, MQ_EXIT_DATA_LENGTH, "REMOTE");
  int wantRemote = has_word(ud, MQ_EXIT_DATA_LENGTH, "REMOTE") || has_word(ud, MQ_EXIT_DATA_LENGTH, "BOTH") ||
                   !has_word(ud, MQ_EXIT_DATA_LENGTH, "MCA");

  if (trace) fprintf(stderr, "[mqxp_legacy_id] ExitId=%d ExitReason=%d\n", (int)pCxp->ExitId, (int)pCxp->ExitReason);

  if (pCxp->ExitId != MQXT_CHANNEL_SEC_EXIT) {
    pCxp->ExitResponse = MQXCC_SUPPRESS_FUNCTION;
    return;
  }

  switch (pCxp->ExitReason) {
    case MQXR_INIT:
    case MQXR_INIT_SEC:
    case MQXR_SEC_MSG:
    case MQXR_TERM:
      pCxp->ExitResponse = MQXCC_OK;
      break;

    case MQXR_SEC_PARMS: {
      /* MQCXP version 6+ carries the MQCSP the application passed (SecurityParms). */
      PMQCSP csp = pCxp->Version >= MQCXP_VERSION_6 ? pCxp->SecurityParms : NULL;
      if (csp && csp->CSPUserIdPtr && csp->CSPUserIdLength > 0 && csp->CSPUserIdLength <= MQ_USER_ID_LENGTH) {
        const char *uid = (const char *)csp->CSPUserIdPtr;
        size_t len = (size_t)csp->CSPUserIdLength;
        if (wantMca) set_padded(pCd->MCAUserIdentifier, uid, len);
        if (wantRemote) set_padded(pCd->RemoteUserIdentifier, uid, len);
        if (trace) fprintf(stderr, "[mqxp_legacy_id] SEC_PARMS user '%.*s' -> %s%s\n", (int)len, uid,
                           wantMca ? "MCAUserIdentifier " : "", wantRemote ? "RemoteUserIdentifier" : "");
      } else if (trace) {
        fprintf(stderr, "[mqxp_legacy_id] SEC_PARMS without a usable MQCSP user ID (MQCXP version %d)\n", (int)pCxp->Version);
      }
      pCxp->ExitResponse = MQXCC_OK;
      break;
    }

    default:
      pCxp->ExitResponse = MQXCC_SUPPRESS_FUNCTION;
      break;
  }
}

/* Windows loads exits by entry point name; MQStart keeps older loaders happy. */
MQXP_EXPORT void MQENTRY MQStart(void) {}
