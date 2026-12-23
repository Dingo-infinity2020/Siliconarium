#include <stdint.h>
#include <stddef.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <errno.h>

#define CONSOLE_UART 0x40600000u
#define MAP_UART 0x40610000u

static volatile uint32_t *uart_regs(uint32_t base) { return (volatile uint32_t *)base; }

void uart_put(uint32_t base, uint8_t data) {
    volatile uint32_t *uart=uart_regs(base);
    while (uart[2] & 8u) { }
    uart[1]=data;
}

int uart_get(uint32_t base) {
    volatile uint32_t *uart=uart_regs(base);
    return uart[2] & 1u ? (int)(uart[0]&255u) : -1;
}

void uart_clear_rx(uint32_t base) { uart_regs(base)[3]=2; }

void board_init(void) {
    uart_regs(CONSOLE_UART)[3]=3;
    uart_regs(MAP_UART)[3]=3;
}

extern unsigned char __heap_start[];
static unsigned char *heap;

void *sbrk(ptrdiff_t amount) {
    if (!heap) heap=__heap_start;
    unsigned char *previous=heap;
    if (amount>0 && (uintptr_t)heap+(uintptr_t)amount>=0x8f000000u) {
        errno=ENOMEM;
        return (void *)-1;
    }
    heap+=amount;
    return previous;
}

int write(int fd, const char *p, int size) {
    (void)fd;
    for (int i=0;i<size;i++) uart_put(CONSOLE_UART,(uint8_t)p[i]);
    return size;
}
int read(int fd, char *p, int size) {(void)fd;(void)p;(void)size;return 0;}
int close(int fd) {(void)fd;return -1;}
int fstat(int fd, struct stat *s) {(void)fd;s->st_mode=S_IFCHR;return 0;}
int isatty(int fd) {(void)fd;return 1;}
int lseek(int fd, int off, int whence) {(void)fd;(void)off;(void)whence;return 0;}
int getpid(void) {return 1;}
int kill(int pid, int signal) {(void)pid;(void)signal;errno=EINVAL;return -1;}
int gettimeofday(struct timeval *tv, void *tz) {(void)tz;tv->tv_sec=0;tv->tv_usec=0;return 0;}
void _exit(int status) {(void)status;for (;;) { }}
