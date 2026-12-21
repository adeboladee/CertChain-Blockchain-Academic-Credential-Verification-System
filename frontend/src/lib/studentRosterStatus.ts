/** Copy used by the destructive-action confirmation dialog (issue #302). */
export function getStatusChangeConfirmation(deactivating: boolean): {
    title: string;
    description: (studentName: string) => string;
} {
    return deactivating
        ? {
              title: 'Deactivate student?',
              description: (studentName) =>
                  `${studentName} will lose roster access immediately. Their issued credentials are unaffected and they can be reactivated later.`,
          }
        : {
              title: 'Reactivate student?',
              description: (studentName) =>
                  `${studentName} will regain roster access immediately. No credentials are reissued.`,
          };
}
