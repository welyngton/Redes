#ifndef _MSG_H_
#define _MSG_H_

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct msg {
	unsigned char marca;
	unsigned char tamanho;
	unsigned char seq:4,tipo:4;
	unsigned char dados[256];
	unsigned char paridade; 
} msg;

unsigned char calc_paridade(msg *m);

unsigned char paridade(msg *m);

#endif
