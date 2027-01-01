// How a PEM arrives when it is copied out of something else than its own file. OpenSSL finds no PEM in
// any of these (APISIX 3.20 answers "failed to parse cert" / "failed to parse key"), though the eye
// and the dashboard's own certificate reader do.

const marks = (pem: string): string[] => /(-----BEGIN [^-]+-----)([\s\S]*?)(-----END [^-]+-----)/.exec(pem)?.slice(1) ?? [];

/** Each layout, from a PEM as openssl writes it. */
export const LAYOUTS = {
  'indented, as in YAML': (pem: string) => pem.replace(/^(?=.)/gm, '    '),
  'its line ends written out, as in JSON': (pem: string) => pem.replace(/\n/g, '\\n'),
  'its line ends written out as CR LF': (pem: string) => pem.replace(/\n/g, '\\r\\n'),
  'a name before it on its line': (pem: string) => `crt: ${pem}`,
  'in quotes, with no last line end': (pem: string) => `"${pem.trimEnd()}"`,
  'CR alone for its line ends': (pem: string) => pem.replace(/\n/g, '\r'),
  'spaces for its line ends': (pem: string) => pem.trimEnd().replace(/\n/g, ' '),
  'a blank line after each line': (pem: string) => pem.replace(/\n/g, '\n\n'),
  'no line ends at all': (pem: string) => marks(pem).map((part) => part.replace(/\n/g, '')).join(''),
};
