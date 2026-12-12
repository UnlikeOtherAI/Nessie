#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
int main(int argc, char **argv) {
  if (argc != 2) return 2;
  struct proc_bsdinfo info;
  if (proc_pidinfo(atoi(argv[1]), PROC_PIDTBSDINFO, 0, &info, sizeof(info)) != sizeof(info)) return 1;
  printf("%.3f\n", (double)info.pbi_start_tvsec * 1000 + (double)info.pbi_start_tvusec / 1000);
  return 0;
}
