#include "raw_socket.h"

/*Cria uma raw socket*/
int RawSocket(const char *device) {
	/* cria socket */
	int fd = socket(PF_PACKET,SOCK_RAW,0);
	if(fd==-1) {
		printf("Erro ao criar socket\n");
	}

	/* pega id do dispositivo */
	struct ifreq ifr;
	memset(&ifr, 0, sizeof(struct ifreq));
	memcpy(ifr.ifr_name, device,sizeof(device));
	if(ioctl(fd, SIOCGIFINDEX, &ifr)==-1) {
		printf("Erro ao pegar id\n");
	}
	int deviceid = ifr.ifr_ifindex;

	/* associa o dispositivo à socket */
	struct sockaddr_ll sll;

	memset(&sll, 0, sizeof(sll));

	sll.sll_family = AF_PACKET;
	sll.sll_ifindex = deviceid;
	sll.sll_protocol = htons(ETH_P_ALL);

	if(bind(fd, (struct sockaddr *) &sll, sizeof(sll))==-1) {
		printf("Erro ao associar dispositivo\n");
	}

	/* coloca socket em mode promiscuo 
	 * para que possa receber todos os
	 * pacotes */
	struct packet_mreq mr;


	memset(&mr, 0, sizeof(mr));

	mr.mr_ifindex = deviceid;
	mr.mr_type = PACKET_MR_PROMISC;

	if (setsockopt(fd, SOL_PACKET, PACKET_ADD_MEMBERSHIP, &mr, sizeof(mr)) == -1) {
		printf("Erro ao setar modo promiscuo\n");
	}
	return fd;
}
